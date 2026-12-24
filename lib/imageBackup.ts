// lib/imageBackup.ts
"use client";

import { imgProxyPath } from "./img";

export const MAX_ORDER_ITEMS = 20;

// Total characters of image data we allow in one order document.
// Firestore's hard limit is 1 MiB (1,048,576 bytes); this leaves ~250 KB for text.
const TOTAL_IMAGE_BUDGET = 800_000;
const MAX_ONE_IMAGE = 200_000;

/** Characters of base64 budget allowed per picture for an order with `count` pictures. */
export function imageBudgetChars(count: number): number {
  const n = Math.max(1, count);
  return Math.max(8_000, Math.min(MAX_ONE_IMAGE, Math.floor(TOTAL_IMAGE_BUDGET / n)));
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string, cors = false): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode image"));
    img.src = src;
  });
}

/**
 * Compresses an image to the best JPEG that fits under maxChars.
 * Tries the largest dimensions first, then lowers quality / size until it fits.
 */
async function compressImage(img: HTMLImageElement, maxChars: number): Promise<string> {
  const srcW = img.naturalWidth || img.width || 0;
  const srcH = img.naturalHeight || img.height || 0;
  if (!srcW || !srcH) return "";

  const longest = Math.max(srcW, srcH);
  const dims = [1600, 1280, 1024, 896, 800, 720, 640, 560, 480, 400, 320, 260, 200, 150];

  let smallest = "";
  let lastDim = 0;

  for (const rawDim of dims) {
    const maxDim = Math.min(rawDim, longest);
    if (maxDim === lastDim) continue;
    lastDim = maxDim;

    const scale = Math.min(1, maxDim / longest);
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return smallest;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const encode = (q: number) => canvas.toDataURL("image/jpeg", q);

    let probe: string;
    try {
      probe = encode(0.62);
    } catch {
      return smallest; // tainted canvas (cross-origin without CORS)
    }
    if (!smallest || probe.length < smallest.length) smallest = probe;

    if (probe.length <= maxChars) {
      let lo = 0.62;
      let hi = 0.9;
      let best = probe;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        const out = encode(mid);
        if (out.length <= maxChars) {
          best = out;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      return best;
    }

    let low: string;
    try {
      low = encode(0.35);
    } catch {
      return smallest;
    }
    if (!smallest || low.length < smallest.length) smallest = low;

    if (low.length <= maxChars) {
      let lo = 0.35;
      let hi = 0.62;
      let best = low;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        const out = encode(mid);
        if (out.length <= maxChars) {
          best = out;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      return best;
    }
  }

  return smallest;
}

/** Compresses a local file into an inline JPEG. */
export async function backupFromFile(file: File, maxChars = MAX_ONE_IMAGE): Promise<string> {
  const dataUrl = await readAsDataUrl(file);
  const img = await loadImage(dataUrl);
  return compressImage(img, maxChars);
}

/** Re-compresses an existing data: URL to fit under maxChars. */
export async function shrinkDataUrl(dataUrl: string, maxChars: number): Promise<string> {
  try {
    if (!dataUrl.startsWith("data:")) return dataUrl;
    const img = await loadImage(dataUrl);
    const out = await compressImage(img, maxChars);
    return out || dataUrl;
  } catch {
    return dataUrl;
  }
}

/**
 * Turns a product picture URL (Alibaba / 1688 / imgbb / any) into a
 * compressed inline JPEG. Uses our path-based /api/img/<hex> proxy first so
 * the browser can always read the pixels and every image has a unique URL.
 */
export async function backupFromUrl(url: string, maxChars = MAX_ONE_IMAGE): Promise<string> {
  if (!url) return "";

  try {
    if (url.startsWith("data:")) {
      const img = await loadImage(url);
      return await compressImage(img, maxChars);
    }

    // Choose a same-origin URL: our proxy handles any remote host safely.
    let fetchUrl = url;
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.origin !== window.location.origin) {
        fetchUrl = imgProxyPath(parsed.toString());
      }
    } catch {
      // keep original
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch(fetchUrl, { cache: "force-cache", signal: controller.signal });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.type.startsWith("image/")) {
          const objectUrl = URL.createObjectURL(blob);
          try {
            const img = await loadImage(objectUrl);
            const out = await compressImage(img, maxChars);
            if (out) return out;
          } finally {
            URL.revokeObjectURL(objectUrl);
          }
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // fall through to direct load below
  }

  // Last resort: load directly (works only if the host sends CORS headers).
  try {
    const img = await loadImage(url, true);
    return await compressImage(img, maxChars);
  } catch {
    return "";
  }
}
