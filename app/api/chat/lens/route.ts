// app/api/chat/lens/route.ts
import { NextResponse } from "next/server";
import { buildSystemPrompt } from "@/lib/chatPrompt";
import { loadStoreSettingsForChat, runChatTool, type ChatProduct } from "@/lib/chatTools";
import { getClientInfo, recordChatTurn, resolveChatUser } from "@/lib/chatLog";
import { getLensRunResult } from "@/lib/chatLens";
import { keywordsFromLensTitles } from "@/lib/chatVision";
import { markPreorderMatched } from "@/lib/chatPreorder";

export const runtime = "nodejs";
export const maxDuration = 60;

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

type IncomingMessage = { role: "user" | "assistant"; content: string };

async function callDeepSeek(systemPrompt: string, messages: IncomingMessage[]): Promise<string> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return "";
  try {
    const res = await fetch(DEEPSEEK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        temperature: 0.6,
        max_tokens: 700,
        stream: false,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return "";
    const json = await res.json();
    return String(json?.choices?.[0]?.message?.content || "").trim();
  } catch {
    return "";
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const runId = typeof body?.runId === "string" ? body.runId.trim() : "";
    const datasetId = typeof body?.datasetId === "string" ? body.datasetId.trim() : "";
    if (!/^[A-Za-z0-9]{6,40}$/.test(runId) || !/^[A-Za-z0-9]{6,40}$/.test(datasetId)) {
      return NextResponse.json({ error: "Invalid search id" }, { status: 400 });
    }

    const result = await getLensRunResult(runId, datasetId);
    if (result.status === "running") {
      return NextResponse.json({ status: "pending" });
    }

    const client = getClientInfo(req);
    const settings = await loadStoreSettingsForChat();
    const whatsapp = settings.whatsappNumber || settings.whatsappChatNumber || "8801879129735";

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
    const lastUser = [...safeMessages].reverse().find((m) => m.role === "user");
    if (lastUser && !lastUser.content.trim()) lastUser.content = photoNote;

    const sessionId =
      typeof body?.sessionId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(body.sessionId)
        ? body.sessionId
        : `lens_${runId}`;
    const page = typeof body?.page === "string" ? body.page.slice(0, 200) : "";
    const preorderId = typeof body?.preorderId === "string" ? body.preorderId : "";
    const chatUser = await resolveChatUser(body?.idToken);

    const titles = result.status === "done" ? result.titles.slice(0, 8) : [];

    let productType = "";
    let keywords: string[] = [];
    if (titles.length > 0) {
      const kw = await keywordsFromLensTitles(titles);
      productType = kw.product_type || titles[0].slice(0, 100);
      keywords = kw.keywords;
    }

    const matched: ChatProduct[] = [];
    const tryQuery = async (q: string) => {
      const query = q.trim();
      if (!query) return;
      const out = await runChatTool("search_products", { query, max_results: 6 });
      for (const p of out.products || []) {
        if (!matched.find((x) => x.id === p.id)) matched.push(p);
      }
    };
    if (keywords.length || productType) {
      await tryQuery([productType, ...keywords].filter(Boolean).join(" "));
      if (matched.length === 0) await tryQuery(productType);
      if (matched.length === 0) {
        for (const k of keywords.slice(0, 5)) {
          await tryQuery(k);
          if (matched.length > 0) break;
        }
      }
    }
    const products = matched.slice(0, 6);

    if (products.length > 0 && preorderId) {
      await markPreorderMatched(preorderId);
    }

    const systemPrompt = `${buildSystemPrompt(settings)}

=== GOOGLE LENS RESULT (photo the customer sent) ===
Google Lens visual-search result: ${result.status === "done" ? "matches found" : "failed / no result"}
Product identified: ${productType || "unknown"}
Search keywords: ${keywords.join(", ") || "-"}
Sample web titles from Google Lens:
${titles.length ? titles.map((t, i) => `${i + 1}. ${t}`).join("\n") : "(none)"}

Store products matching these keywords (${products.length}):
${
  products.length
    ? JSON.stringify(
        products.map((p) => ({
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
- If no products were found: if a product name/type is identified, say this product is not in our store right now — but we CAN PRE-ORDER / IMPORT it specially from China for the customer. Ask them to message us on WhatsApp (${whatsapp}) with the photo to place the pre-order. If nothing could be identified, say you couldn't identify the product clearly and ask for a clearer photo or the product name, and offer WhatsApp.
- Mirror the customer's language (Bangla script / Banglish / English). Never invent products or prices.`;

    let reply = await callDeepSeek(
      systemPrompt,
      safeMessages.length ? safeMessages : [{ role: "user", content: photoNote }]
    );
    if (!reply) {
      reply = products.length
        ? `I found ${products.length} matching product(s) in our store.`
        : `Sorry, this product is not in our store right now — but we can pre-order it for you. Please message us on WhatsApp ${whatsapp} with the photo.`;
    }

    await recordChatTurn({
      sessionId,
      page,
      user: chatUser,
      userMessage: `[Photo] ${lastUser && lastUser.content !== photoNote ? lastUser.content : "(Google Lens search)"}`.trim(),
      assistantMessage: reply,
      productIds: products.map((p) => p.id),
      client,
    });

    return NextResponse.json({ status: "done", reply, products });
  } catch (err: any) {
    console.error("[chat/lens] error:", err);
    return NextResponse.json({ error: "Lens search failed" }, { status: 500 });
  }
}
