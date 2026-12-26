// app/api/chat/route.ts
import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { buildSystemPrompt } from "@/lib/chatPrompt";
import {
  chatToolDefinitions,
  loadStoreSettingsForChat,
  runChatTool,
  type ChatProduct,
} from "@/lib/chatTools";
import {
  getClientInfo,
  recordChatTurn,
  resolveChatUser,
} from "@/lib/chatLog";
import { analyzeProductImage, visionConfigured } from "@/lib/chatVision";
import { getPublicOrigin, saveTempChatImage, startLensRun } from "@/lib/chatLens";
import { recordPreorderRequest } from "@/lib/chatPreorder";

export const runtime = "nodejs";
export const maxDuration = 60;

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

type IncomingMessage = { role: "user" | "assistant"; content: string };

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 20; // text messages per IP per minute
const IMAGE_RATE_LIMIT = 6; // photo searches per IP per minute

const rateMap = new Map<string, number[]>();
const imageRateMap = new Map<string, number[]>();

function allowFrom(map: Map<string, number[]>, ip: string, limit: number): boolean {
  const now = Date.now();
  const list = (map.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= limit) {
    map.set(ip, list);
    return false;
  }
  list.push(now);
  map.set(ip, list);
  if (map.size > 2000) map.clear();
  return true;
}

function dedupeProducts(list: ChatProduct[]): ChatProduct[] {
  const seen = new Set<string>();
  const out: ChatProduct[] = [];
  for (const p of list) {
    if (!p?.id || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
    if (out.length >= 6) break;
  }
  return out;
}

function cleanSessionId(value: unknown, fallbackSeed: string): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (/^[A-Za-z0-9_-]{8,64}$/.test(raw)) return raw;
  return "s_" + createHash("sha1").update(fallbackSeed).digest("hex").slice(0, 24);
}

export async function POST(req: Request) {
  try {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      console.error("[chat] DEEPSEEK_API_KEY is missing");
      return NextResponse.json(
        { error: "Chat assistant is not configured yet. Please message us on WhatsApp." },
        { status: 500 }
      );
    }

    const body = await req.json().catch(() => ({}));

    const client = getClientInfo(req);
    const ip = client.ip;
    if (!allowFrom(rateMap, ip, RATE_LIMIT)) {
      return NextResponse.json(
        { error: "Too many messages. Please wait a minute and try again." },
        { status: 429 }
      );
    }

    const rawImage = typeof body?.image === "string" ? body.image.trim() : "";
    const image = rawImage.startsWith("data:image/") ? rawImage : "";
    if (image && image.length > 2_500_000) {
      return NextResponse.json(
        { error: "Photo is too large. Please choose a smaller image." },
        { status: 413 }
      );
    }
    if (image && !allowFrom(imageRateMap, ip, IMAGE_RATE_LIMIT)) {
      return NextResponse.json(
        { error: "Too many photo searches. Please wait a minute and try again." },
        { status: 429 }
      );
    }

    const photoNote = "(customer sent a photo of a product)";
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const safeMessages: IncomingMessage[] = rawMessages
      .filter(
        (m: any) =>
          m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string"
      )
      .slice(-12)
      .map((m: any) => ({ role: m.role, content: m.content.slice(0, 2000) }))
      .filter((m: IncomingMessage) => m.content.trim() || m.role === "user");

    const lastUserMessage = [...safeMessages].reverse().find((m) => m.role === "user");
    if (!lastUserMessage || (!lastUserMessage.content.trim() && !image)) {
      return NextResponse.json({ error: "No message provided" }, { status: 400 });
    }
    if (!lastUserMessage.content.trim()) lastUserMessage.content = photoNote;

    const sessionId = cleanSessionId(body?.sessionId, `${ip}|${client.userAgent}`);
    const page = typeof body?.page === "string" ? body.page.slice(0, 200) : "";
    const chatUser = await resolveChatUser(body?.idToken);

    const settings = await loadStoreSettingsForChat();
    let systemPrompt = buildSystemPrompt(settings);
    const collectedProducts: ChatProduct[] = [];
    let preorderPending: { productType: string; description: string; keywords: string[] } | null = null;

    const finish = async (reply: string, products: ChatProduct[], log = true) => {
      const finalProducts = dedupeProducts(products);
      if (log) {
        const logText = image
          ? `[Photo] ${lastUserMessage.content === photoNote ? "" : lastUserMessage.content}`.trim()
          : lastUserMessage.content;
        await recordChatTurn({
          sessionId,
          page,
          user: chatUser,
          userMessage: logText,
          assistantMessage: reply,
          productIds: finalProducts.map((p) => p.id),
          client,
        });
      }
      return NextResponse.json({ reply, products: finalProducts });
    };

    const whatsapp =
      settings.whatsappNumber || settings.whatsappChatNumber || "8801879129735";

    if (image) {
      if (!visionConfigured()) {
        return finish(
          "Sorry, I can't view photos right now. Please type the product name or message us on WhatsApp for quick help.",
          []
        );
      }

      const vision = await analyzeProductImage(image);
      if (!vision) {
        return finish(
          "Sorry, I couldn't read this photo clearly. Please try another photo or type the product name — or message us on WhatsApp for quick help.",
          []
        );
      }

      const matched: ChatProduct[] = [];
      if (vision.is_product) {
        const tryQuery = async (q: string) => {
          const query = q.trim();
          if (!query) return;
          const out = await runChatTool("search_products", { query, max_results: 6 });
          for (const p of out.products || []) {
            if (!matched.find((x) => x.id === p.id)) matched.push(p);
          }
        };

        const joined = [vision.product_type, ...vision.keywords].filter(Boolean).join(" ");
        await tryQuery(joined);
        if (matched.length === 0) await tryQuery(vision.product_type);
        if (matched.length === 0) {
          for (const k of vision.keywords.slice(0, 5)) {
            await tryQuery(k);
            if (matched.length > 0) break;
          }
        }
      }

      collectedProducts.push(...matched.slice(0, 6));

      // Nothing matched locally → ask Google Lens (async) before saying "not available".
      if (matched.length === 0 && vision.is_product) {
        const origin = getPublicOrigin(req);
        if (origin && !/^https?:\/\/(localhost|127\.|\[::1\])/i.test(origin)) {
          const imageId = await saveTempChatImage(image);
          const lens = imageId
            ? await startLensRun(`${origin}/api/chat/img/${imageId}`)
            : null;
          if (lens) {
            const preorderId = await recordPreorderRequest({
              productName: vision.product_type,
              description: vision.description,
              keywords: vision.keywords,
              image,
              sessionId,
              page,
              user: chatUser,
            });
            return NextResponse.json({
              reply: "🔎 One moment — I'm checking Google Lens to find this product for you…",
              products: [],
              lens,
              preorderId: preorderId || undefined,
            });
          }
        }
        preorderPending = {
          productType: vision.product_type,
          description: vision.description,
          keywords: vision.keywords,
        };
      }

      systemPrompt += `

=== CUSTOMER SENT A PHOTO (this message) ===
Vision analysis of the photo:
- Product recognised: ${vision.is_product ? "yes" : "no (not a clear product photo)"}
- Product type: ${vision.product_type || "unknown"}
- Description: ${vision.description || ""}
- Search keywords: ${vision.keywords.join(", ") || "-"}
- Colours: ${vision.colors.join(", ") || "-"}
- Confidence: ${Math.round((vision.confidence || 0) * 100)}%

Store products found by searching the catalog with those keywords (${matched.length}):
${
  matched.length
    ? JSON.stringify(
        matched.slice(0, 6).map((p) => ({
          id: p.id,
          title: p.title,
          price: p.price,
          inStock: p.inStock,
          url: `/product/${p.id}`,
        }))
      )
    : "(none)"
}

RULES FOR THIS REPLY:
- If products were found above: say you found matching product(s) in the store and mention up to 3 with their real title and price. Product cards are shown to the customer automatically.
- If no products were found: say politely that this product is not in our store right now — but we CAN PRE-ORDER / IMPORT it specially from China for the customer. Ask them to message us on WhatsApp (${whatsapp}) with the photo to confirm the pre-order.
- If the photo is not a clear product photo: say you couldn't identify a product clearly and ask for a clearer photo or the product name.
- Mirror the customer's language (Bangla script / Banglish / English). If they sent only a photo, a short English or Bangla reply is fine. Never invent products or prices.`;
    }

    const apiMessages: any[] = [{ role: "system", content: systemPrompt }, ...safeMessages];
    let finalReply = "";

    for (let round = 0; round < 4; round++) {
      const res = await fetch(DEEPSEEK_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: DEEPSEEK_MODEL,
          messages: apiMessages,
          tools: chatToolDefinitions,
          tool_choice: "auto",
          temperature: 0.6,
          max_tokens: 700,
          stream: false,
        }),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.error(`[chat] DeepSeek error ${res.status}: ${text.slice(0, 500)}`);
        throw new Error(`DeepSeek API error (${res.status})`);
      }

      const json = await res.json();
      const msg = json?.choices?.[0]?.message;
      if (!msg) throw new Error("Empty AI response");

      const toolCalls: any[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];

      if (toolCalls.length === 0) {
        finalReply =
          String(msg.content || "").trim() ||
          "Sorry, I couldn't answer that right now. Please message us on WhatsApp for quick help.";
        break;
      }

      apiMessages.push({ role: "assistant", content: msg.content || "", tool_calls: toolCalls });

      for (const call of toolCalls) {
        const name = String(call?.function?.name || "");
        let args: Record<string, any> = {};
        try {
          args = JSON.parse(String(call?.function?.arguments || "{}"));
        } catch {
          args = {};
        }
        const out = await runChatTool(name, args);
        if (out.products?.length) collectedProducts.push(...out.products);
        apiMessages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(out.forModel),
        });
      }
    }

    if (!finalReply) {
      finalReply =
        "Sorry, I'm having trouble with that question. Please message us on WhatsApp and our team will help you right away.";
    }

    if (preorderPending) {
      await recordPreorderRequest({
        productName: preorderPending.productType,
        description: preorderPending.description,
        keywords: preorderPending.keywords,
        image,
        sessionId,
        page,
        user: chatUser,
      });
    }

    return finish(finalReply, collectedProducts);
  } catch (err: any) {
    console.error("[chat] route error:", err);
    return NextResponse.json(
      { error: "Chat is unavailable right now. Please message us on WhatsApp." },
      { status: 500 }
    );
  }
}
