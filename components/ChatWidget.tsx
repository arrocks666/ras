"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatBDT } from "@/lib/adminOrders";
import { imgSrc } from "@/lib/img";
import { loadSettings } from "@/lib/firestoreSettings";

type WidgetProduct = {
  id: string;
  title: string;
  price: number;
  image: string;
  inStock?: boolean;
  stock?: number;
};

type Msg = {
  id: string;
  role: "user" | "assistant";
  content: string;
  products?: WidgetProduct[];
};

const WELCOME: Msg = {
  id: "welcome",
  role: "assistant",
  content:
    "Hi! 👋 I'm Ratri's Artistry Assistant. Ask me about products, prices, delivery, COD or your order — English, বাংলা or Banglish, যেভাবে খুশি!",
};

const QUICK_CHIPS = ["Delivery charge?", "COD available?", "Track my order", "Best perfume?"];

export default function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [whatsapp, setWhatsapp] = useState("8801879129735");
  const scrollRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(0);

  const nextId = () => `m_${Date.now()}_${++idRef.current}`;

  useEffect(() => {
    loadSettings()
      .then((s) => {
        const num = s.whatsappNumber || s.whatsappChatNumber || "8801879129735";
        if (num) setWhatsapp(num.replace(/\D/g, ""));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, open]);

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || loading) return;

    const userMsg: Msg = { id: nextId(), role: "user", content: text };
    const history = [...messages, userMsg]
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Chat unavailable");

      const replyMsg: Msg = {
        id: nextId(),
        role: "assistant",
        content: data.reply || "Sorry, I couldn't answer that.",
        products: Array.isArray(data.products) ? data.products : [],
      };
      setMessages((prev) => [...prev, replyMsg]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          role: "assistant",
          content: `Sorry, I'm having trouble connecting right now. Please message us on WhatsApp for quick help.`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    send();
  };

  return (
    <>
      {/* Floating button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Open chat"
        className="fixed bottom-24 right-4 z-[80] flex h-14 w-14 items-center justify-center rounded-full bg-[#E8546B] text-2xl text-white shadow-[0_10px_30px_rgba(232,84,107,0.45)] transition hover:scale-105 md:bottom-6 md:right-6"
      >
        {open ? "✕" : "💬"}
      </button>

      {open && (
        <div className="fixed bottom-44 right-4 z-[80] flex h-[min(540px,calc(100vh-12rem))] w-[360px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-[#FAD4DD] bg-white shadow-2xl md:bottom-24 md:right-6">
          {/* Header */}
          <div className="flex items-center gap-3 border-b border-[#FAD4DD] bg-gradient-to-r from-[#FFF6F6] to-white px-4 py-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E8546B] text-white font-bold">
              R
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-[#2B1A24]">Ratri Assistant</p>
              <p className="text-[10px] font-medium text-green-600">● Online — replies instantly</p>
            </div>
            <a
              href={`https://wa.me/${whatsapp}?text=${encodeURIComponent("Hi, I need help from Ratri's Artistry.")}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-[#FAD4DD] bg-white px-2.5 py-1.5 text-[10px] font-bold text-[#6B5558] transition hover:border-[#E8546B] hover:text-[#E8546B]"
            >
              WhatsApp
            </a>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xl leading-none text-[#A88F92] hover:text-[#E8546B]"
              aria-label="Close chat"
            >
              ✕
            </button>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto bg-[#FFF9FA] p-3">
            {messages.map((m) => (
              <div key={m.id}>
                <div
                  className={`max-w-[85%] whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    m.role === "user"
                      ? "ml-auto rounded-br-sm bg-[#E8546B] text-white"
                      : "rounded-bl-sm border border-[#FAD4DD] bg-white text-[#2B1A24]"
                  }`}
                >
                  {m.content}
                </div>

                {m.role === "assistant" && m.products && m.products.length > 0 && (
                  <div className="mt-2 grid max-w-[92%] grid-cols-2 gap-2">
                    {m.products.slice(0, 4).map((p) => (
                      <Link
                        key={p.id}
                        href={`/product/${p.id}`}
                        className="group overflow-hidden rounded-xl border border-[#FAD4DD] bg-white shadow-sm transition hover:border-[#E8546B]"
                      >
                        <div className="flex aspect-square w-full items-center justify-center overflow-hidden bg-[#FFF6F6]">
                          {p.image ? (
                            <img
                              src={imgSrc(p.image)}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-contain transition group-hover:scale-105"
                            />
                          ) : (
                            <span className="text-2xl">🛍️</span>
                          )}
                        </div>
                        <div className="p-2">
                          <p className="line-clamp-2 text-[11px] font-semibold text-[#2B1A24]">{p.title}</p>
                          <p className="mt-1 text-xs font-bold text-[#E8546B]">{formatBDT(p.price)}</p>
                          {p.inStock === false && (
                            <p className="text-[10px] font-semibold text-red-500">Out of stock</p>
                          )}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex w-16 items-center gap-1 rounded-2xl rounded-bl-sm border border-[#FAD4DD] bg-white px-3 py-3">
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#E8546B]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#E8546B] [animation-delay:0.15s]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#E8546B] [animation-delay:0.3s]" />
              </div>
            )}
          </div>

          {/* Quick chips */}
          <div className="flex gap-2 overflow-x-auto border-t border-[#FAD4DD] bg-white px-3 py-2">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => send(chip)}
                disabled={loading}
                className="shrink-0 rounded-full border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-1.5 text-[11px] font-semibold text-[#6B5558] transition hover:border-[#E8546B] hover:text-[#E8546B] disabled:opacity-50"
              >
                {chip}
              </button>
            ))}
          </div>

          {/* Input */}
          <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-[#FAD4DD] bg-white p-3">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Type your question…"
              disabled={loading}
              className="min-w-0 flex-1 rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="rounded-xl bg-[#E8546B] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#d1475e] disabled:opacity-40"
            >
              Send
            </button>
          </form>

          <p className="border-t border-[#FAD4DD]/60 bg-white px-3 py-1.5 text-center text-[9px] text-[#A88F92]">
            AI assistant · for exact confirmation, message us on WhatsApp
          </p>
        </div>
      )}
    </>
  );
}
