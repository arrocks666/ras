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

export const runtime = "nodejs";
export const maxDuration = 60;

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

type IncomingMessage = { role: "user" | "assistant"; content: string };

const rateMap = new Map<string, number[]>();
const RATE_LIMIT = 20; // messages per IP per minute
const RATE_WINDOW_MS = 60_000;

function allowRate(ip: string): boolean {
  const now = Date.now();
  const list = (rateMap.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_LIMIT) {
    rateMap.set(ip, list);
    return false;
  }
  list.push(now);
  rateMap.set(ip, list);
  if (rateMap.size > 2000) rateMap.clear();
  return true;
}

function dedupeProducts(list: ChatProduct[]): ChatProduct[] {
  const seen = new Set<string>();
  const out: ChatProduct[] = [];
  for (const p of list) {
    if (!p?.id || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
    if (out.length >= 4) break;
  }
  return out;
}

function cleanSessionId(value: unknown, fallbackSeed: string): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (/^[A-Za-z0-9_-]{8,64}$/.test(raw)) return raw;
  return (
    "s_" +
    createHash("sha1").update(fallbackSeed).digest("hex").slice(0, 24)
  );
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

    const client = getClientInfo(req);
    const ip = client.ip;
    if (!allowRate(ip)) {
      return NextResponse.json({ error: "Too many messages. Please wait a minute and try again." }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const safeMessages: IncomingMessage[] = rawMessages
      .filter(
        (m: any) =>
          m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.trim()
      )
      .slice(-12)
      .map((m: any) => ({ role: m.role, content: m.content.slice(0, 2000) }));

    const lastUserMessage = [...safeMessages].reverse().find((m) => m.role === "user");
    if (!lastUserMessage) {
      return NextResponse.json({ error: "No message provided" }, { status: 400 });
    }

    const sessionId = cleanSessionId(
      body?.sessionId,
      `${ip}|${client.userAgent}`
    );
    const page = typeof body?.page === "string" ? body.page.slice(0, 200) : "";
    const chatUser = await resolveChatUser(body?.idToken);

    const settings = await loadStoreSettingsForChat();
    const systemPrompt = buildSystemPrompt(settings);

    const apiMessages: any[] = [{ role: "system", content: systemPrompt }, ...safeMessages];
    const collectedProducts: ChatProduct[] = [];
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

    const products = dedupeProducts(collectedProducts);

    // Save the conversation so the Control Room can review it.
    await recordChatTurn({
      sessionId,
      page,
      user: chatUser,
      userMessage: lastUserMessage.content,
      assistantMessage: finalReply,
      productIds: products.map((p) => p.id),
      client,
    });

    return NextResponse.json({ reply: finalReply, products });
  } catch (err: any) {
    console.error("[chat] route error:", err);
    return NextResponse.json(
      { error: "Chat is unavailable right now. Please message us on WhatsApp." },
      { status: 500 }
    );
  }
}
