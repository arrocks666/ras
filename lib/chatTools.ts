// lib/chatTools.ts
// Read-only Firestore tools the assistant can call.
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "./firebase";
import { DEFAULT_SETTINGS, type StoreSettings } from "./firestoreSettings";

export type ChatProduct = {
  id: string;
  title: string;
  price: number;
  image: string;
  inStock: boolean;
  stock: number;
  categoryId?: string;
};

type CatalogEntry = ChatProduct & { searchText: string };

let catalogCache: { at: number; list: CatalogEntry[] } | null = null;
const CATALOG_TTL_MS = 60_000;

async function getCatalog(): Promise<CatalogEntry[]> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.list;
  const snap = await getDocs(collection(db, "products"));
  const list: CatalogEntry[] = snap.docs.map((d) => {
    const x = d.data() as any;
    const title = String(x.title || "");
    return {
      id: d.id,
      title,
      price: Number(x.price) || 0,
      image: String(x.image || ""),
      inStock: x.inStock !== false,
      stock: Number(x.stock ?? x.stockCount) || 0,
      categoryId: x.categoryId || "",
      searchText: `${title} ${x.description || ""} ${x.subcategory || ""} ${x.categoryId || ""}`.toLowerCase(),
    };
  });
  catalogCache = { at: Date.now(), list };
  return list;
}

// Banglish / Bengali common words → English keywords used in product titles.
const ALIASES: Record<string, string[]> = {
  juta: ["shoe", "sneaker", "slipper", "heel", "boot", "formal"],
  shoe: ["shoe", "sneaker"],
  jutas: ["shoe", "sneaker"],
  shari: ["saree", "dress"],
  saree: ["saree"],
  ghori: ["watch"],
  watch: ["watch"],
  panjabi: ["shirt"],
  kurti: ["dress", "top"],
  battery: ["power bank", "charger"],
  powerbank: ["power bank"],
  headphone: ["earbud", "headphone"],
  earbud: ["earbud", "headphone"],
  charger: ["charger", "cable"],
  mobile: ["phone", "mobile", "case"],
  bag: ["bag", "handbag", "backpack"],
  makeup: ["makeup", "cosmetic", "lipstick"],
  perfume: ["perfume", "fragrance"],
  ring: ["ring", "jewelry"],
  necklace: ["necklace", "jewelry"],
  earring: ["earring", "jewelry"],
  toy: ["toy", "doll"],
  heater: ["heater", "winter"],
  cup: ["cup", "mug"],
  glass: ["glass", "bottle"],
  pant: ["pant", "jeans", "trouser"],
  tshirt: ["t-shirt", "tshirt"],
  jersey: ["jersey", "shirt"],
  // Bengali script
  "জুতা": ["shoe", "sneaker"],
  "শাড়ি": ["saree"],
  "ঘড়ি": ["watch"],
  "ব্যাগ": ["bag"],
  "পাঞ্জাবি": ["shirt"],
  "চার্জার": ["charger"],
  "হেডফোন": ["headphone"],
  "পারফিউম": ["perfume"],
  "রিং": ["ring"],
  "গহনা": ["jewelry"],
};

function searchProducts(list: CatalogEntry[], query: string, max: number): CatalogEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const rawWords = q.split(/\s+/).filter(Boolean);
  const tokens = new Set<string>();
  for (const w of rawWords) {
    tokens.add(w);
    const clean = w.replace(/[^a-z0-9]/g, "");
    const mapped = ALIASES[clean] || ALIASES[w];
    if (mapped) {
      for (const m of mapped) {
        for (const part of m.split(/\s+/)) tokens.add(part);
      }
    }
  }

  const scored = list
    .map((p) => {
      const title = p.title.toLowerCase();
      let score = 0;
      for (const w of rawWords) {
        if (w.length >= 2 && title.includes(w)) score += 4;
        else if (w.length >= 2 && p.searchText.includes(w)) score += 1;
      }
      for (const t of tokens) {
        if (t.length >= 2 && title.includes(t)) score += t.length >= 4 ? 2 : 1;
      }
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);

  return scored.map((x) => x.p);
}

export async function loadStoreSettingsForChat(): Promise<StoreSettings> {
  try {
    const snap = await getDoc(doc(db, "settings", "general"));
    if (snap.exists()) {
      return { ...DEFAULT_SETTINGS, ...(snap.data() as Partial<StoreSettings>) };
    }
  } catch (err) {
    console.error("[chat] settings load failed:", err);
  }
  return DEFAULT_SETTINGS;
}

function normalizePhone(input: string): string {
  const digits = String(input || "").replace(/\D/g, "");
  if (digits.startsWith("880") && digits.length === 13) return "0" + digits.slice(3);
  if (digits.startsWith("88") && digits.length === 13) return "0" + digits.slice(3);
  return digits;
}

export const chatToolDefinitions = [
  {
    type: "function",
    function: {
      name: "search_products",
      description:
        "Search the live Ratri's Artistry store catalog by product name or type. Use this before answering any price, availability, or product recommendation question. Understands Banglish words like juta, shari, ghori, bag, panjabi, perfume.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Product keywords (English preferred; Banglish also accepted)" },
          max_results: { type: "number", description: "Maximum products to return (1-8)" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_product",
      description: "Get full details for one product by its id (price, stock, colours, sizes, link).",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_order_status",
      description:
        "Look up an order status. Requires the order ID and the phone number used on the order. Never reveal order details if they do not match.",
      parameters: {
        type: "object",
        properties: {
          order_id: { type: "string" },
          phone: { type: "string" },
        },
        required: ["order_id", "phone"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_store_info",
      description: "Get current store contact details, delivery time, shipping rates, payment info and FAQ.",
      parameters: { type: "object", properties: {} },
    },
  },
];

export type ToolResult = {
  forModel: Record<string, unknown>;
  products?: ChatProduct[];
};

export async function runChatTool(name: string, args: Record<string, any>): Promise<ToolResult> {
  try {
    if (name === "search_products") {
      const query = String(args?.query ?? "").trim();
      if (!query) return { forModel: { error: "query is required" } };
      const max = Math.max(1, Math.min(8, Number(args?.max_results) || 5));
      const all = await getCatalog();
      let found = searchProducts(all, query, max);
      if (found.length === 0) {
        const words = query.split(/\s+/).filter((w) => w.length >= 3);
        for (const w of words) {
          found = searchProducts(all, w, max);
          if (found.length > 0) break;
        }
      }

      const products: ChatProduct[] = found.map((p) => ({
        id: p.id,
        title: p.title,
        price: p.price,
        image: p.image,
        inStock: p.inStock,
        stock: p.stock,
        categoryId: p.categoryId,
      }));

      return {
        forModel: {
          count: products.length,
          products: products.map((p) => ({
            id: p.id,
            title: p.title,
            price: p.price,
            inStock: p.inStock,
            stock: p.stock,
            url: `/product/${p.id}`,
          })),
          note: products.length
            ? "Only use these real products and prices in your reply."
            : "No matching product found in the store. Tell the customer you could not find it and offer WhatsApp help. Do not invent products.",
        },
        products,
      };
    }

    if (name === "get_product") {
      const id = String(args?.id ?? "").trim();
      if (!id) return { forModel: { error: "id is required" } };
      const snap = await getDoc(doc(db, "products", id));
      if (!snap.exists()) return { forModel: { error: "Product not found" } };
      const x = snap.data() as any;
      const product: ChatProduct = {
        id: snap.id,
        title: String(x.title || ""),
        price: Number(x.price) || 0,
        image: String(x.image || ""),
        inStock: x.inStock !== false,
        stock: Number(x.stock ?? x.stockCount) || 0,
        categoryId: x.categoryId || "",
      };
      return {
        forModel: {
          ...product,
          description: String(x.description || "").slice(0, 300),
          colors: Array.isArray(x.colors) ? x.colors.map((c: any) => c?.label).filter(Boolean).slice(0, 12) : [],
          sizes: Array.isArray(x.sizes) ? x.sizes.slice(0, 20) : [],
          url: `/product/${snap.id}`,
        },
        products: [product],
      };
    }

    if (name === "get_order_status") {
      const orderId = String(args?.order_id ?? args?.orderId ?? "").trim();
      const phoneInput = String(args?.phone ?? "").trim();
      if (!orderId || !phoneInput) {
        return { forModel: { error: "Ask the customer for both the order ID and the phone number used on the order." } };
      }
      const snap = await getDoc(doc(db, "orders", orderId));
      if (!snap.exists()) {
        return { forModel: { error: "Order not found. Ask them to double-check the order ID." } };
      }
      const o = snap.data() as any;
      const orderPhone = String(o.address?.phone || o.userPhone || "");
      const a = normalizePhone(phoneInput);
      const b = normalizePhone(orderPhone);
      const match = !!a && !!b && (a === b || (a.length >= 6 && b.length >= 6 && a.slice(-6) === b.slice(-6)));
      if (!match) {
        return { forModel: { error: "Order ID and phone number do not match. Do not reveal any order details. Ask them to re-check both." } };
      }

      const labels: Record<string, string> = {
        placed: "Order Placed",
        confirmed: "Payment Confirmed",
        processing: "Processing in China",
        shipped: "Shipped to Bangladesh",
        arrived: "Arrived in Bangladesh",
        "out-for-delivery": "Out for Delivery",
        delivered: "Delivered",
      };

      return {
        forModel: {
          order_id: orderId,
          status: labels[o.status] || o.status || "Unknown",
          status_code: o.status || "",
          created_at: o.createdAt ? new Date(o.createdAt).toISOString().slice(0, 10) : null,
          payment_method: o.paymentMethod || null,
          total: Number(o.total) || 0,
          paid: Number(o.paidAmount) || 0,
          due: Math.max(0, (Number(o.total) || 0) - (Number(o.paidAmount) || 0)),
          items: (o.items || []).map((it: any) => ({
            title: it.title || "Product",
            quantity: Number(it.quantity) || 0,
            price: Number(it.price) || 0,
          })),
        },
      };
    }

    if (name === "get_store_info") {
      const s = await loadStoreSettingsForChat();
      return {
        forModel: {
          store_name: s.storeName,
          website: "https://ratrisartistry.com",
          contact_phone: s.contactPhone,
          contact_email: s.contactEmail,
          contact_hours: s.contactHours,
          whatsapp: s.whatsappNumber || s.whatsappChatNumber,
          estimated_delivery: s.estimatedDeliveryDays,
          shipping_charge: s.shippingCharge,
          shipping_rates: s.shippingRates,
          faq: s.faqItems,
          payment: {
            bkash: s.bkashNumber,
            nagad: s.nagadNumber,
            bank_name: s.bankName,
            bank_account: s.bankAccountNumber,
            bank_holder: s.bankAccountHolder,
          },
        },
      };
    }

    return { forModel: { error: `Unknown tool: ${name}` } };
  } catch (err: any) {
    console.error(`[chat] tool ${name} failed:`, err);
    return { forModel: { error: "The store lookup failed. Ask the customer to try again or contact WhatsApp." } };
  }
}
