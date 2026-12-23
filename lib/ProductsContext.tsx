"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
  useCallback,
} from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "./firebase";
import { imgSrc } from "./img";
import { CATEGORIES } from "./categories";

export type Product = {
  id: string;
  title: string;
  subtitle?: string;
  price: number;
  priceMax?: number;
  priceCnyMin?: number;
  priceCnyMax?: number;
  priceOriginalCny?: number;
  oldPrice: number;
  discount: number;
  rating: number;
  reviews: number;
  image: string;
  gallery: string[];
  colors: { id: string; label: string; hex: string; image?: string }[];
  sizes: string[];
  variants?: any[];
  specs?: { name: string; value: string }[];
  videoUrl?: string;
  inStock: boolean;
  stockCount: number;
  stock?: number;
  lowStockAt?: number;
  costPrice?: number;
  features: { icon: string; label: string }[];
  description: string;
  sourceUrl?: string;
  moq?: number;
  supplierName?: string;
  isLive?: boolean;
  isFlashSale?: boolean;
  isTrending?: boolean;
  categoryId?: string;
  category?: string;
  subcategoryId?: string;
  subcategory?: string;
  weightKg?: number;
  views?: number;
};

type ProductsContextType = {
  products: Product[];
  loading: boolean;
  refresh: (opts?: { silent?: boolean }) => Promise<void>;
};

const ProductsContext = createContext<ProductsContextType | null>(null);

const normKey = (v: unknown) =>
  String(v ?? "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();

// slug and name → the category it belongs to, so half-filled documents still resolve
const SUB_INDEX = CATEGORIES.flatMap((c) =>
  c.subcategories.map((s) => ({ categoryId: c.id, slug: s.slug, name: s.name }))
);

function resolveCategoryFields(data: any) {
  let categoryId = String(data?.categoryId || data?.category || "").trim();
  let subcategoryId = String(data?.subcategoryId || "").trim();
  let subcategory = String(data?.subcategory || "").trim();

  if (categoryId && !CATEGORIES.some((c) => c.id === categoryId)) categoryId = "";

  const hints = [subcategoryId, subcategory].filter(Boolean);
  for (const hint of hints) {
    const asSlug = String(hint).toLowerCase().trim();
    const asName = normKey(hint);
    const hit =
      SUB_INDEX.find((s) => s.slug === asSlug) ||
      SUB_INDEX.find((s) => normKey(s.name) === asName);
    if (hit) {
      if (!categoryId) categoryId = hit.categoryId;
      if (!subcategoryId) subcategoryId = hit.slug;
      if (!subcategory) subcategory = hit.name;
      break;
    }
  }

  return { categoryId, subcategoryId, subcategory };
}

export function ProductsProvider({ children }: { children: ReactNode }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const snap = await getDocs(collection(db, "products"));
      const list: Product[] = snap.docs.map((d) => {
        const data = d.data() as Omit<Product, "id">;
        const colors = Array.isArray(data.colors) ? data.colors : [];
        const cat = resolveCategoryFields(data);
        return {
          ...data,
          id: d.id,
          categoryId: cat.categoryId || undefined,
          subcategoryId: cat.subcategoryId || undefined,
          subcategory: cat.subcategory || undefined,
          image: imgSrc(data.image),
          gallery: Array.isArray(data.gallery) ? data.gallery.map((g) => imgSrc(g)) : [],
          colors: colors.map((c: any) =>
            c && typeof c === "object" ? { ...c, image: c.image ? imgSrc(c.image) : c.image } : c
          ),
          sizes: Array.isArray(data.sizes) ? data.sizes : [],
        };
      });
      list.sort((a, b) => {
        if (a.isTrending && !b.isTrending) return -1;
        if (!a.isTrending && b.isTrending) return 1;
        return (b.rating ?? 0) - (a.rating ?? 0);
      });
      setProducts(list);
    } catch (err) {
      console.error("Failed to load products:", err);
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Coming back to the shop tab after adding a product in the Control Room
  // should show it — without a full page reload.
  useEffect(() => {
    let last = 0;
    const maybeRefresh = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last < 45_000) return;
      last = now;
      refresh({ silent: true });
    };
    window.addEventListener("focus", maybeRefresh);
    document.addEventListener("visibilitychange", maybeRefresh);
    return () => {
      window.removeEventListener("focus", maybeRefresh);
      document.removeEventListener("visibilitychange", maybeRefresh);
    };
  }, [refresh]);

  return (
    <ProductsContext.Provider value={{ products, loading, refresh }}>
      {children}
    </ProductsContext.Provider>
  );
}

export function useProducts() {
  const ctx = useContext(ProductsContext);
  if (!ctx) throw new Error("useProducts must be used inside ProductsProvider");
  return ctx;
}
