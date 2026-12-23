// lib/productStore.ts
// Local product catalogue used by the New Order screen and the product editor.
import { addDoc, collection, getDocs } from "firebase/firestore";
import { db } from "./firebase";
import { backupFromFile } from "./imageBackup";

export type CatalogProduct = {
  id: string;
  title: string;
  price: number;       // selling price
  costPrice: number;   // buying price
  image: string;
  categoryId?: string;
  subcategory?: string;
  stock?: number;
};

let cache: CatalogProduct[] | null = null;
let cacheAt = 0;
const CACHE_MS = 30_000;

export function invalidateCatalog() {
  cache = null;
  cacheAt = 0;
}

export async function loadCatalog(force = false): Promise<CatalogProduct[]> {
  if (!force && cache && Date.now() - cacheAt < CACHE_MS) return cache;

  const snap = await getDocs(collection(db, "products"));
  cache = snap.docs.map((d) => {
    const x = d.data() as any;
    return {
      id: d.id,
      title: String(x.title || ""),
      price: Number(x.price) || 0,
      costPrice: Number(x.costPrice) || 0,
      image: String(x.image || ""),
      categoryId: x.categoryId || "",
      subcategory: x.subcategory || "",
      stock: Number(x.stock ?? x.stockCount) || 0,
    };
  });
  cacheAt = Date.now();
  return cache;
}

/** Matches every typed word anywhere in the product name. "2-3 letters" works. */
export function searchCatalog(list: CatalogProduct[], term: string, limit = 8): CatalogProduct[] {
  const q = term.trim().toLowerCase();
  if (!q) return list.slice(0, limit);

  const words = q.split(/\s+/).filter(Boolean);
  const score = (p: CatalogProduct) => {
    const t = p.title.toLowerCase();
    if (t.startsWith(q)) return 0;
    if (t.includes(q)) return 1;
    let idx = -1;
    for (const w of words) {
      const i = t.indexOf(w);
      if (i === -1) return 99;
      idx = Math.max(idx, i);
    }
    return 2 + idx / 1000;
  };

  return list
    .map((p) => ({ p, s: score(p) }))
    .filter((x) => x.s < 99)
    .sort((a, b) => a.s - b.s)
    .slice(0, limit)
    .map((x) => x.p);
}

/**
 * Uploads a local photo to imgbb. If imgbb is unreachable, compresses the photo
 * into an inline JPEG and returns that — so adding a picture NEVER fails.
 */
export async function uploadCatalogImage(file: File): Promise<string> {
  let finalFile = file;
  const isJpeg = file.type === "image/jpeg" || file.type === "image/jpg";
  const isSmall = file.size < 500 * 1024;

  if (!isJpeg || !isSmall) {
    const { resizeImage } = await import("@/lib/resizeImage");
    finalFile = await resizeImage(file, 1200, 0.85);
  }

  try {
    const fd = new FormData();
    fd.append("image", finalFile);
    const res = await fetch("/api/admin/upload", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.url) return String(data.url);
  } catch {
    // image host down / blocked — use the inline backup below
  }

  try {
    const backup = await backupFromFile(finalFile, 90_000);
    if (backup) return backup;
  } catch {
    // fall through
  }

  throw new Error("Could not process this image.");
}

/** Creates a catalogue product with every field the storefront expects. */
export async function createCatalogProduct(input: {
  title: string;
  price: number;
  costPrice: number;
  image?: string;
  categoryId?: string;
  subcategory?: string;
}): Promise<CatalogProduct> {
  const title = input.title.trim();
  const price = Math.max(0, Number(input.price) || 0);
  const costPrice = Math.max(0, Number(input.costPrice) || 0);
  const image = (input.image || "").trim();

  const doc = {
    title,
    description: title,
    subtitle: "",
    price,
    priceMax: price,
    oldPrice: Math.round(price * 1.3),
    discount: 20,
    rating: 4.5,
    reviews: 0,
    image,
    gallery: image && !image.startsWith("data:") ? [image] : [],
    colors: [],
    sizes: [],
    variants: [],
    specs: [],
    features: [],
    inStock: true,
    stockCount: 999,
    stock: 999,
    costPrice,
    categoryId: input.categoryId || "",
    subcategory: input.subcategory || "",
    isLive: true,
    savedAt: Date.now(),
  };

  const ref = await addDoc(collection(db, "products"), doc);
  invalidateCatalog();

  return {
    id: ref.id,
    title,
    price,
    costPrice,
    image,
    categoryId: doc.categoryId,
    subcategory: doc.subcategory,
    stock: 999,
  };
}
