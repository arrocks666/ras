import { NextResponse } from "next/server";
import { db } from "@/lib/firebase";
import { doc, setDoc, serverTimestamp } from "firebase/firestore";
import { CATEGORIES } from "@/lib/categories";

const normKey = (v: unknown) =>
  String(v ?? "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { product, categoryId, subcategory, subcategoryId, isTrending, inStock } = body;

    if (!product || !product.id) {
      return NextResponse.json({ error: "Invalid product data" }, { status: 400 });
    }
    if (!categoryId) {
      return NextResponse.json({ error: "Category is required" }, { status: 400 });
    }

    // Resolve the category once, so both the id and the readable name are stored.
    const cat = CATEGORIES.find((c) => c.id === categoryId);
    if (!cat) {
      return NextResponse.json({ error: `Unknown category: ${categoryId}` }, { status: 400 });
    }

    // Accept either a slug or a display name from older callers, and write both fields.
    const subSlugOrName = String(subcategoryId ?? subcategory ?? "").trim();
    const sub = subSlugOrName
      ? cat.subcategories.find(
          (s) => s.slug === subSlugOrName || normKey(s.name) === normKey(subSlugOrName)
        )
      : undefined;

    const productDoc: Record<string, unknown> = {
      ...product,
      // always complete — the shop filters on these
      categoryId: cat.id,
      category: cat.name,
      subcategoryId: sub ? sub.slug : "",
      subcategory: sub ? sub.name : "",
      isTrending: !!isTrending,
      isFlashSale: false,
      isLive: true,
      inStock: inStock !== undefined ? inStock : true,
      savedAt: typeof product?.savedAt === "number" ? product.savedAt : Date.now(),
      updatedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    };

    // Firestore rejects undefined — and empty strings are fine, so only strip undefined.
    Object.keys(productDoc).forEach((key) => {
      if (productDoc[key] === undefined) delete productDoc[key];
    });

    await setDoc(doc(db, "products", String(product.id)), productDoc);

    return NextResponse.json({
      success: true,
      productId: product.id,
      categoryId: cat.id,
      subcategoryId: sub ? sub.slug : "",
    });
  } catch (err: any) {
    console.error("Add product API error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to add product" },
      { status: 500 }
    );
  }
}
