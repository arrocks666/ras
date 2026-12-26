// lib/chatLens.ts
// Google Lens visual search via the Apify actor (async run, polled by the widget).
// Also stores the temp photo in Firestore so Apify can fetch it by URL.
import { addDoc, collection, doc, getDoc, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";

const DEFAULT_ACTOR = "s-r~google-lens";

export type LensRun = { runId: string; datasetId: string };
export type LensMatch = { title: string; source?: string; price?: string; currency?: string };
export type LensResult =
  | { status: "running" }
  | { status: "failed" }
  | { status: "done"; titles: string[]; matches: LensMatch[] };

/** Temp store of the customer photo (auto-discardable: chat_images collection). */
export async function saveTempChatImage(dataUrl: string): Promise<string | null> {
  try {
    const ref = await addDoc(collection(db, "chat_images"), {
      data: dataUrl.slice(0, 500_000),
      createdAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    console.warn("[chatLens] save image failed:", err);
    return null;
  }
}

export async function loadTempChatImage(id: string): Promise<string | null> {
  try {
    const snap = await getDoc(doc(db, "chat_images", id));
    if (!snap.exists()) return null;
    return String((snap.data() as any)?.data || "") || null;
  } catch {
    return null;
  }
}

/** Public origin of the site (used to build a URL Apify can download). */
export function getPublicOrigin(req: Request): string {
  const h = req.headers;
  const host =
    (h.get("x-forwarded-host") || h.get("host") || "").split(",")[0].trim() ||
    new URL(req.url).host;
  const proto =
    (h.get("x-forwarded-proto") || "").split(",")[0].trim() ||
    (/^(localhost|127\.|\[::1\])/i.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

export async function startLensRun(imageUrl: string): Promise<LensRun | null> {
  const token = process.env.APIFY_TOKEN;
  if (!token) return null;
  const actor = process.env.APIFY_LENS_ACTOR_ID || DEFAULT_ACTOR;
  try {
    const res = await fetch(`https://api.apify.com/v2/acts/${actor}/runs?token=${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_urls: [imageUrl], language: "en" }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn(`[chatLens] start failed ${res.status}: ${text.slice(0, 200)}`);
      return null;
    }
    const json = await res.json();
    const runId = String(json?.data?.id || "");
    const datasetId = String(json?.data?.defaultDatasetId || "");
    if (!runId || !datasetId) return null;
    return { runId, datasetId };
  } catch (err: any) {
    console.warn("[chatLens] start error:", err?.message || err);
    return null;
  }
}

export async function getLensRunResult(runId: string, datasetId: string): Promise<LensResult> {
  const token = process.env.APIFY_TOKEN;
  if (!token) return { status: "failed" };
  try {
    const r = await fetch(
      `https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}?token=${token}`,
      { signal: AbortSignal.timeout(12000) }
    );
    if (!r.ok) return { status: "failed" };
    const j = await r.json();
    const st = String(j?.data?.status || "");
    if (st === "READY" || st === "RUNNING") return { status: "running" };
    if (st !== "SUCCEEDED") return { status: "failed" };

    const d = await fetch(
      `https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?token=${token}&clean=true&limit=1`,
      { signal: AbortSignal.timeout(15000) }
    );
    if (!d.ok) return { status: "failed" };
    const items = await d.json();
    const row = Array.isArray(items) ? items[0] : null;
    const matches: LensMatch[] = Array.isArray(row?.matches)
      ? row.matches
          .slice(0, 12)
          .map((m: any) => ({
            title: String(m?.title || "").trim(),
            source: String(m?.source_domain || ""),
            price: String(m?.price || ""),
            currency: String(m?.currency || ""),
          }))
          .filter((m: LensMatch) => m.title)
      : [];
    return { status: "done", titles: matches.map((m) => m.title).slice(0, 8), matches };
  } catch (err: any) {
    console.warn("[chatLens] status error:", err?.message || err);
    return { status: "failed" };
  }
}
