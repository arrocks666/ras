// lib/chatVision.ts
// Server-side: identify the product in a customer's photo using a vision model.
// Providers: Google Gemini (GEMINI_API_KEY) primary, Groq (GROQ_API_KEY) fallback.

export type VisionAnalysis = {
  is_product: boolean;
  product_type: string;
  keywords: string[];
  colors: string[];
  description: string;
  confidence: number;
};

export type LensKeywords = { product_type: string; keywords: string[] };

const VISION_SCHEMA = {
  type: "OBJECT",
  properties: {
    is_product: { type: "BOOLEAN" },
    product_type: { type: "STRING" },
    keywords: { type: "ARRAY", items: { type: "STRING" } },
    colors: { type: "ARRAY", items: { type: "STRING" } },
    description: { type: "STRING" },
    confidence: { type: "NUMBER" },
  },
  required: ["is_product", "product_type", "keywords", "colors", "description", "confidence"],
};

const KEYWORDS_SCHEMA = {
  type: "OBJECT",
  properties: {
    product_type: { type: "STRING" },
    keywords: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["product_type", "keywords"],
};

const PROMPT = `You are the product-recognition assistant for "Ratri's Artistry", an online shop in Bangladesh that imports products from China (1688).
The customer sent a photo. It may be blurry, low-resolution, compressed, have Chinese text or watermarks, or be a screenshot taken from a video/reel. Identify the MAIN product the customer wants.

Look carefully: focus on the main product (clothing, shoes, bag, jewellery, watch, cosmetics, perfume, electronics, camera, earbuds, power bank, home/kitchen item, stationery, toy, etc.) and ignore people, backgrounds, text overlays and watermarks. If several products appear, pick the largest/central one. If there is no sellable product (e.g. a selfie with no product, a pure text screenshot), set is_product to false.
Read any visible brand names, logos or printed text on the product and use them in the keywords.

Fill the JSON:
- is_product: true if a sellable product is visible
- product_type: short English name, e.g. "women's floral crossbody bag"
- keywords: 5 to 8 lowercase English search keywords found in product titles, most important first; include synonyms, e.g. bag, handbag, crossbody, purse
- colors: main colours in English
- description: one short English sentence: material, style, use
- confidence: 0 to 1, how sure you are about the product type
Be concrete: prefer "women's pink quilted crossbody bag" over "accessory".`;

function safeJson(text: string): any | null {
  if (!text) return null;
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {}
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]);
    } catch {}
  }
  return null;
}

function toAnalysis(raw: any): VisionAnalysis | null {
  if (!raw || typeof raw !== "object") return null;
  const keywords = Array.isArray(raw.keywords)
    ? raw.keywords.map((k: any) => String(k).toLowerCase().trim()).filter(Boolean).slice(0, 10)
    : [];
  const colors = Array.isArray(raw.colors)
    ? raw.colors.map((c: any) => String(c).trim()).filter(Boolean).slice(0, 5)
    : [];
  const confidence = Number(raw.confidence);
  return {
    is_product: raw.is_product !== false,
    product_type: String(raw.product_type || "").slice(0, 120),
    keywords,
    colors,
    description: String(raw.description || "").slice(0, 300),
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.5,
  };
}

function getModels(): string[] {
  return Array.from(
    new Set(
      [
        process.env.GEMINI_VISION_MODEL || "",
        "gemini-3.5-flash-lite",
        "gemini-flash-lite-latest",
        "gemini-flash-latest",
        "gemini-3.5-flash",
      ].filter(Boolean)
    )
  );
}

async function geminiJson(parts: any[], schema: any, maxTokens = 1024): Promise<any | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  for (const model of getModels()) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: maxTokens,
              responseMimeType: "application/json",
              responseSchema: schema,
            },
          }),
          signal: AbortSignal.timeout(20000),
        }
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.warn(`[chatVision] Gemini ${model} error ${res.status}: ${text.slice(0, 160)}`);
        continue;
      }
      const json = await res.json();
      const text =
        json?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text || "").join("") || "";
      const parsed = safeJson(text);
      if (parsed) return parsed;
    } catch (err: any) {
      console.warn(`[chatVision] Gemini ${model} failed:`, err?.message || err);
    }
  }
  return null;
}

async function groqAnalyze(dataUrl: string): Promise<VisionAnalysis | null> {
  const key = process.env.GROQ_API_KEY;
  if (!key) return null;
  const model = process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct";
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: PROMPT },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
        temperature: 0.2,
        max_tokens: 600,
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn(`[chatVision] Groq error ${res.status}: ${text.slice(0, 200)}`);
      return null;
    }
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content || "";
    const parsed = safeJson(text);
    return parsed ? toAnalysis(parsed) : null;
  } catch (err: any) {
    console.warn("[chatVision] Groq failed:", err?.message || err);
    return null;
  }
}

export function visionConfigured(): boolean {
  return !!(process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY);
}

export async function analyzeProductImage(dataUrl: string): Promise<VisionAnalysis | null> {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(dataUrl.trim());
  if (!m) return null;
  const mime = m[1];
  const base64 = m[2];
  if (base64.length > 3_000_000) return null;

  const parsed = await geminiJson(
    [{ inline_data: { mime_type: mime, data: base64 } }, { text: PROMPT }],
    VISION_SCHEMA
  );
  const gemini = parsed ? toAnalysis(parsed) : null;
  if (gemini) return gemini;
  return groqAnalyze(dataUrl);
}

/** Turns Google Lens result titles (mixed languages) into English catalog search keywords. */
export async function keywordsFromLensTitles(titles: string[]): Promise<LensKeywords> {
  const clean = titles.map((t) => String(t || "").trim()).filter(Boolean).slice(0, 8);
  if (clean.length === 0) return { product_type: "", keywords: [] };

  const prompt = `These are the top Google Lens visual-search result titles for a photo a customer sent to an online shop (titles may be in Vietnamese, Chinese, English or other languages, and may include shop or brand names).

${clean.map((t, i) => `${i + 1}. ${t}`).join("\n")}

Work out what product this is and how an English product catalog would describe it. Return JSON with:
- product_type: short English product name (e.g. "glitter marker pen set", "pink digital camera")
- keywords: 5 to 8 lowercase English keywords for matching product titles (include generic words like bag, camera, marker, marker pen, lipstick, shoe, etc.)`;

  const parsed = await geminiJson([{ text: prompt }], KEYWORDS_SCHEMA, 400);
  if (parsed && typeof parsed === "object") {
    const kws = Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k: any) => String(k).toLowerCase().trim()).filter(Boolean).slice(0, 8)
      : [];
    const pt = String(parsed.product_type || "").trim();
    if (kws.length || pt) return { product_type: pt, keywords: kws };
  }

  // Heuristic fallback: most common latin words from the titles.
  const stop = new Set([
    "with", "from", "for", "and", "the", "new", "set", "pcs", "ship", "free",
    "official", "shop", "store", "buy", "online", "best", "high", "quality",
    "original", "product", "products", "amazon", "aliexpress", "shopee",
    "lazada", "ebay", "tiktok",
  ]);
  const counts = new Map<string, number>();
  for (const t of clean) {
    for (const w of t.toLowerCase().split(/[^a-z0-9]+/)) {
      if (w.length < 3 || stop.has(w)) continue;
      counts.set(w, (counts.get(w) || 0) + 1);
    }
  }
  const words = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([w]) => w)
    .slice(0, 8);
  return { product_type: clean[0].slice(0, 80), keywords: words };
}
