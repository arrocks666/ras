// lib/chatLog.ts
// Server-side helpers: identify the visitor, verify logged-in customer, and
// persist chat sessions to Firestore so the Control Room can review them.
//
// Firestore layout:
//   chat_sessions/{sessionId}                  -> one document per browser chat session
//     ip, city, region, country, device, userAgent, page
//     uid, name, phone, isLoggedIn
//     startedAt, updatedAt, lastMessage, lastRole, messageCount
//   chat_sessions/{sessionId}/messages/{msgId} -> { role, content, at, atMs, productIds }
import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";

export type ChatUser = {
  uid: string;
  name?: string;
  phone?: string;
};

export type ChatGeo = {
  city?: string;
  region?: string;
  country?: string;
};

const MAX_FIELD = 200;
const MAX_MESSAGE = 4000;

function clip(value: unknown, max = MAX_FIELD): string {
  return String(value ?? "").slice(0, max).trim();
}

// ---------------------------------------------------------------------------
// Visitor info from request headers
// ---------------------------------------------------------------------------
export function getClientInfo(req: Request): {
  ip: string;
  geo: ChatGeo;
  device: string;
  userAgent: string;
} {
  const h = req.headers;

  // Netlify sets the real client IP here; fall back to standard proxy headers.
  const ip =
    clip(h.get("x-nf-client-connection-ip"), 80) ||
    clip(h.get("x-forwarded-for")?.split(",")[0], 80) ||
    clip(h.get("x-real-ip"), 80) ||
    "local";

  // Netlify provides geo data as base64 JSON in x-nf-geo:
  //   { "geo": { "city": "...", "country": { "code": "BD", "name": "..." } } }
  const geo: ChatGeo = {};
  const rawGeo = h.get("x-nf-geo");
  if (rawGeo) {
    try {
      const parsed = JSON.parse(Buffer.from(rawGeo, "base64").toString("utf8"));
      const g = parsed?.geo || parsed || {};
      const country = g?.country;
      geo.city = clip(g?.city, 80) || undefined;
      geo.region = clip(g?.region || g?.subdivision?.name, 80) || undefined;
      geo.country =
        clip(typeof country === "string" ? country : country?.name || country?.code, 80) ||
        undefined;
    } catch {
      // ignore malformed geo header
    }
  }
  if (!geo.country) {
    geo.country = clip(h.get("x-country"), 80) || undefined;
  }

  const userAgent = clip(h.get("user-agent"), 300);
  const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(userAgent);
  const device = isMobile ? "Mobile" : userAgent ? "Desktop" : "Unknown";

  return { ip, geo, device, userAgent };
}

// ---------------------------------------------------------------------------
// Logged-in customer (verified via Firebase ID token)
// ---------------------------------------------------------------------------
type CacheEntry = { user: ChatUser | null; at: number };
const userCache = new Map<string, CacheEntry>();
const USER_CACHE_TTL_MS = 10 * 60_000;

export async function resolveChatUser(idToken?: unknown): Promise<ChatUser | null> {
  if (typeof idToken !== "string" || idToken.length < 20 || idToken.length > 4096) {
    return null;
  }

  const now = Date.now();
  const cached = userCache.get(idToken);
  if (cached && now - cached.at < USER_CACHE_TTL_MS) return cached.user;

  try {
    const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
    if (!apiKey) return null;

    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) {
      console.warn(`[chatLog] token lookup failed (${res.status})`);
      userCache.set(idToken, { user: null, at: now });
      return null;
    }

    const json = await res.json().catch(() => ({}));
    const uid = String(json?.users?.[0]?.localId || "");
    if (!uid) {
      userCache.set(idToken, { user: null, at: now });
      return null;
    }

    const snap = await getDoc(doc(db, "users", uid));
    const d: any = snap.exists() ? snap.data() : {};
    const name =
      clip(d?.name || d?.savedAddress?.name, 120) || undefined;
    const phone =
      clip(d?.phone || d?.savedAddress?.phone, 40) || undefined;

    const user: ChatUser = { uid, name, phone };
    if (userCache.size > 2000) userCache.clear();
    userCache.set(idToken, { user, at: now });
    return user;
  } catch (err: any) {
    console.error("[chatLog] resolveChatUser error:", err?.message || err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Save one user-message + assistant-reply turn
// ---------------------------------------------------------------------------
export async function recordChatTurn(args: {
  sessionId: string;
  page?: string;
  user: ChatUser | null;
  userMessage: string;
  assistantMessage: string;
  productIds?: string[];
  client: ReturnType<typeof getClientInfo>;
}): Promise<void> {
  try {
    const { sessionId, page, user, client } = args;
    const sessionRef = doc(db, "chat_sessions", sessionId);
    const existing = await getDoc(sessionRef).catch(() => null);

    const userMsgRef = doc(collection(db, "chat_sessions", sessionId, "messages"));
    const botMsgRef = doc(collection(db, "chat_sessions", sessionId, "messages"));

    const nowMs = Date.now();
    const batch = writeBatch(db);

    const sessionData: Record<string, any> = {
      sessionId,
      ip: client.ip,
      city: client.geo.city || "",
      region: client.geo.region || "",
      country: client.geo.country || "",
      device: client.device,
      userAgent: client.userAgent,
      page: clip(page, 200),
      updatedAt: serverTimestamp(),
      lastMessage: clip(args.assistantMessage || args.userMessage, 200),
      lastRole: "assistant",
      messageCount:
        ((existing?.data()?.messageCount as number) || 0) + 2,
    };

    if (!existing?.exists()) {
      sessionData.startedAt = serverTimestamp();
    }

    // If the visitor is logged in, show their name instead of the IP.
    if (user) {
      sessionData.isLoggedIn = true;
      sessionData.uid = user.uid;
      sessionData.name = user.name || "";
      sessionData.phone = user.phone || "";
    } else {
      sessionData.isLoggedIn = false;
    }

    batch.set(sessionRef, sessionData, { merge: true });

    batch.set(userMsgRef, {
      role: "user",
      content: clip(args.userMessage, MAX_MESSAGE),
      at: serverTimestamp(),
      atMs: nowMs,
    });

    batch.set(botMsgRef, {
      role: "assistant",
      content: clip(args.assistantMessage, MAX_MESSAGE),
      at: serverTimestamp(),
      atMs: nowMs + 1,
      productIds: (args.productIds || []).slice(0, 4),
    });

    await batch.commit();
  } catch (err: any) {
    // Logging must never break the chat itself.
    console.error("[chatLog] recordChatTurn error:", err?.message || err);
  }
}
