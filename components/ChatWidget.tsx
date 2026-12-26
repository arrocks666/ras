"use client";

import { ClipboardEvent, FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { formatBDT } from "@/lib/adminOrders";
import { imgSrc } from "@/lib/img";
import { loadSettings } from "@/lib/firestoreSettings";
import { useAuth } from "@/lib/AuthContext";
import { backupFromFile } from "@/lib/imageBackup";
import AssistantAvatar from "@/components/AssistantAvatar";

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
  image?: string;
  products?: WidgetProduct[];
};

const WELCOME: Msg = {
  id: "welcome",
  role: "assistant",
  content:
    "Hi! 👋 I'm RA's Assistant — your AI shopping helper at Ratri's Artistry. Ask me about products, prices, delivery, COD or your order — or send me a photo of any product and I'll find it in our store 📷. English, বাংলা or Banglish, যেভাবে খুশি!",
};

const QUICK_CHIPS = ["📷 Send photo", "Delivery charge?", "COD available?", "Track my order", "Best perfume?"];

export const OPEN_ASSISTANT_EVENT = "open-assistant-chat";

export default function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [pendingImage, setPendingImage] = useState("");
  const [preparingImage, setPreparingImage] = useState(false);
  const [whatsapp, setWhatsapp] = useState("8801879129735");
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const idRef = useRef(0);
  const sessionRef = useRef<string>("");
  const { user } = useAuth();

  const nextId = () => `m_${Date.now()}_${++idRef.current}`;

  // Open the chat when the header avatar buttons are clicked.
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_ASSISTANT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ASSISTANT_EVENT, onOpen);
  }, []);

  // One chat-session id per browser, so the Control Room can group the conversation.
  useEffect(() => {
    try {
      const KEY = "ras_chat_session";
      let sid = localStorage.getItem(KEY) || "";
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(sid)) {
        const rnd =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID().replace(/-/g, "")
            : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
        sid = `s_${rnd}`;
        localStorage.setItem(KEY, sid);
      }
      sessionRef.current = sid;
    } catch {
      if (!sessionRef.current) {
        sessionRef.current = `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      }
    }
  }, []);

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
  }, [messages, loading, open, pendingImage]);

  const handleImageFile = async (file: File) => {
    if (!file.type.startsWith("image/")) return;
    if (file.size > 10 * 1024 * 1024) {
      alert("Image must be under 10 MB.");
      return;
    }
    setPreparingImage(true);
    try {
      // Compresses to a JPEG data URL (≤ ~220k chars) that the server can analyse.
      const dataUrl = await backupFromFile(file, 220_000);
      if (dataUrl) setPendingImage(dataUrl);
    } catch {
      // ignore
    } finally {
      setPreparingImage(false);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleImageFile(file);
          break;
        }
      }
    }
  };

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    const imageData = pendingImage || undefined;
    if ((!text && !imageData) || loading) return;

    const userMsg: Msg = { id: nextId(), role: "user", content: text, image: imageData };
    const history = [...messages, userMsg]
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content || (m.image ? "[Photo]" : "") }))
      .filter((m) => m.content);

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setPendingImage("");
    setLoading(true);

    try {
      let idToken: string | undefined;
      if (user) {
        try {
          idToken = await user.getIdToken();
        } catch {
          idToken = undefined;
        }
      }
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history,
          image: imageData,
          sessionId: sessionRef.current || undefined,
          idToken,
          page: typeof window !== "undefined" ? window.location.pathname : "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Chat unavailable");

      if (data?.lens?.runId && data?.lens?.datasetId) {
        // Google Lens is searching in the background (takes ~20–30s).
        const pendingId = nextId();
        setMessages((prev) => [
          ...prev,
          { id: pendingId, role: "assistant", content: data.reply || "🔎 Checking Google Lens…" },
        ]);

        let finalMsg: Msg | null = null;
        for (let attempt = 0; attempt < 16; attempt++) {
          await new Promise((r) => setTimeout(r, 3000));
          try {
            const r2 = await fetch("/api/chat/lens", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                runId: data.lens.runId,
                datasetId: data.lens.datasetId,
                preorderId: data.preorderId,
                messages: history,
                sessionId: sessionRef.current || undefined,
                idToken,
                page: typeof window !== "undefined" ? window.location.pathname : "",
              }),
            });
            const d2 = await r2.json().catch(() => ({}));
            if (!r2.ok) continue;
            if (d2?.status === "pending") continue;
            finalMsg = {
              id: pendingId,
              role: "assistant",
              content:
                d2.reply ||
                "Sorry, I couldn't find this product in our store. Please message us on WhatsApp for quick help.",
              products: Array.isArray(d2.products) ? d2.products : [],
            };
            break;
          } catch {
            // keep polling
          }
        }
        if (!finalMsg) {
          finalMsg = {
            id: pendingId,
            role: "assistant",
            content:
              "Sorry, the photo search is taking too long. Please message us on WhatsApp for quick help with this product.",
          };
        }
        setMessages((prev) => prev.map((m) => (m.id === pendingId ? finalMsg! : m)));
      } else {
        const replyMsg: Msg = {
          id: nextId(),
          role: "assistant",
          content: data.reply || "Sorry, I couldn't answer that.",
          products: Array.isArray(data.products) ? data.products : [],
        };
        setMessages((prev) => [...prev, replyMsg]);
      }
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

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed bottom-2 left-2 right-2 z-[95] flex h-[min(620px,calc(100dvh-5.5rem))] flex-col overflow-hidden rounded-2xl border border-[#FAD4DD] bg-white shadow-2xl sm:bottom-6 sm:left-auto sm:right-6 sm:h-[560px] sm:w-[380px]"
      role="dialog"
      aria-label="RA's Assistant chat"
      onPaste={onPaste}
    >
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-[#FAD4DD] bg-gradient-to-r from-[#FFF1F5] to-white px-4 py-3">
        <div className="relative shrink-0">
          <AssistantAvatar className="h-11 w-11 rounded-full ring-2 ring-white" />
          <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-green-500 ring-2 ring-white" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-bold text-[#2B1A24]">
            RA&rsquo;s Assistant
            <span className="rounded-full bg-[#E8546B]/10 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-[#E8546B]">
              AI
            </span>
          </p>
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
              {m.image && (
                <img
                  src={m.image}
                  alt="Sent photo"
                  className="mb-2 max-h-48 w-full rounded-xl object-cover"
                />
              )}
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
            onClick={() => (chip === "📷 Send photo" ? fileRef.current?.click() : send(chip))}
            disabled={loading}
            className="shrink-0 rounded-full border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-1.5 text-[11px] font-semibold text-[#6B5558] transition hover:border-[#E8546B] hover:text-[#E8546B] disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Photo preview */}
      {pendingImage && (
        <div className="flex items-center gap-2 border-t border-[#FAD4DD] bg-white px-3 py-2">
          <img
            src={pendingImage}
            alt=""
            className="h-14 w-14 rounded-lg border border-[#FAD4DD] object-cover"
          />
          <span className="text-[11px] font-medium text-[#6B5558]">
            Photo attached — ask anything or press Send
          </span>
          <button
            type="button"
            onClick={() => setPendingImage("")}
            aria-label="Remove photo"
            className="ml-auto flex h-6 w-6 items-center justify-center rounded-full bg-[#FFF6F6] text-xs text-[#A88F92] hover:text-[#E8546B]"
          >
            ✕
          </button>
        </div>
      )}

      {/* Input */}
      <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-[#FAD4DD] bg-white p-3">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImageFile(f);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={loading || preparingImage}
          aria-label="Send a photo"
          title="Send a photo"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] text-lg text-[#E8546B] transition hover:border-[#E8546B] disabled:opacity-40"
        >
          {preparingImage ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#E8546B] border-t-transparent" />
          ) : (
            "📷"
          )}
        </button>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Type your question… or paste a photo"
          disabled={loading}
          className="min-w-0 flex-1 rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={loading || (!input.trim() && !pendingImage)}
          className="rounded-xl bg-[#E8546B] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#d1475e] disabled:opacity-40"
        >
          Send
        </button>
      </form>

      <p className="border-t border-[#FAD4DD]/60 bg-white px-3 py-1.5 text-center text-[9px] text-[#A88F92]">
        AI assistant · photos are matched automatically · for exact confirmation, message us on WhatsApp
      </p>
    </div>,
    document.body
  );
}
