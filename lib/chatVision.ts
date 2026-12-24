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

const PROMPT = `You are the product-recognition assistant for "Ratri's Artistry", an online shop in Bangladesh that imports products from China (1688).
The customer sent a photo. It may be blurry, low-resolution, compressed, have Chinese text or watermarks, or be a screenshot taken from a video/reel. Identify the MAIN product the customer wants.

Look carefully: focus on the main product (clothing, shoes, bag, jewellery, watch, cosmetics, perfume, electronics, camera, earbuds, power bank, home/kitchen item, stationery, toy, etc.) and ignore people, backgrounds, text overlays and watermarks. If several products appear, pick the largest/central one. If there is no sellable product (e.g. a selfie with no product, a pure text screenshot), set is_product to false.

Return ONLY JSON with this exact shape:
{
  "is_product": true,
  "product_type": "short English name, e.g. 'women's floral crossbody bag'",
  "keywords": ["5 to 8 lowercase English search keywords found in product titles, most important first; include synonyms, e.g. bag, handbag, crossbody, purse"],
  "colors": ["main colours in English"],
  "description": "one short English sentence: material, style, use",
  "confidence": 0.0
}
confidence is 0 to 1: how sure you are about the product type. Be concrete: prefer "women's pink quilted crossbody bag" over "accessory".`;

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

async function geminiAnalyze(mime: string, data: string): Promise<VisionAnalysis | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const models = Array.from(
    new Set([
      process.env.GEMINI_VISION_MODEL || "gemini-2.5-flash",
      "gemini-2.0-flash",
      "gemini-flash-latest",
    ])
  );
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { inline_data: { mime_type: mime, data } },
                  { text: PROMPT },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 700,
              responseMimeType: "application/json",
            },
          }),
          signal: AbortSignal.timeout(20000),
        }
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.warn(`[chatVision] Gemini ${model} error ${res.status}: ${text.slice(0, 200)}`);
        continue;
      }
      const json = await res.json();
      const text =
        json?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text || "").join("") || "";
      const parsed = safeJson(text);
      if (parsed) return toAnalysis(parsed);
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

  const gemini = await geminiAnalyze(mime, base64);
  if (gemini) return gemini;
  return groqAnalyze(dataUrl);
}
