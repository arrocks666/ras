"use client";

import { use, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { doc, getDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { CATEGORIES } from "@/lib/categories";
import { formatBDT } from "@/lib/adminOrders";
import { backupFromFile } from "@/lib/imageBackup";

export default function AdminProductDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();

  const [product, setProduct] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [priceStr, setPriceStr] = useState<string>("0");
  const [costStr, setCostStr] = useState<string>("");
  const [title, setTitle] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [subcategoryId, setSubcategoryId] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [uploading, setUploading] = useState(false);

  const currentCategory = CATEGORIES.find(c => c.id === categoryId);

  useEffect(() => {
    async function load() {
      try {
        const snap = await getDoc(doc(db, "products", id));
        if (snap.exists()) {
          const data = snap.data();
          setProduct({ id: snap.id, ...data });
          setPriceStr(String(data.price || 0));
          setCostStr(data.costPrice ? String(data.costPrice) : "");
          setTitle(data.title || "");
          setCategoryId(data.categoryId || "");
          setSubcategoryId((data as any).subcategoryId || "");
          setImageUrl(data.image || "");
        }
      } catch (err) { console.error(err); }
      finally { setLoading(false); }
    }
    load();
  }, [id]);

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return alert("Please choose an image file");
    if (file.size > 8 * 1024 * 1024) return alert("Image must be under 8 MB");
    setUploading(true);
    try {
      let finalFile = file;
      const isJpeg = file.type === "image/jpeg" || file.type === "image/jpg";
      const isSmall = file.size < 500 * 1024;
      if (!isJpeg || !isSmall) {
        const { resizeImage } = await import("@/lib/resizeImage");
        finalFile = await resizeImage(file, 1200, 0.85);
      }

      // Try the image host first; if it's unreachable, keep an inline copy.
      let url = "";
      try {
        const fd = new FormData();
        fd.append("image", finalFile);
        const res = await fetch("/api/admin/upload", { method: "POST", body: fd });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.url) url = String(data.url);
      } catch {
        // ignore — fallback below
      }

      if (!url) {
        const backup = await backupFromFile(finalFile, 90_000);
        if (!backup) throw new Error("Could not process the image");
        url = backup;
      }

      setImageUrl(url);
    } catch (err: any) {
      alert("Could not add the photo: " + (err?.message || "unknown error"));
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const subName = currentCategory?.subcategories.find(s => s.slug === subcategoryId)?.name;
      const finalPrice = Number(priceStr) || 0;
      const finalCost = Number(costStr) || 0;

      const oldBase = Number(product.price) || 0;
      const variants = Array.isArray(product.variants)
        ? product.variants.map((v: any) => {
            const vp = Number(v?.price) || 0;
            const scaled = oldBase > 0 && vp > 0 ? Math.round((vp * finalPrice) / oldBase) : finalPrice;
            return { ...v, price: scaled };
          })
        : undefined;

      const oldPrice = Number(product.oldPrice) || 0;

      const patch: Record<string, unknown> = {
        title,
        price: finalPrice,
        priceMax: finalPrice,
        costPrice: finalCost,
        oldPrice: oldPrice > finalPrice ? oldPrice : Math.round(finalPrice * 1.3),
        discount:
          finalPrice > 0
            ? Math.max(
                0,
                Math.round(
                  (((oldPrice > finalPrice ? oldPrice : Math.round(finalPrice * 1.3)) - finalPrice) /
                    (oldPrice > finalPrice ? oldPrice : Math.round(finalPrice * 1.3))) *
                    100
                )
              )
            : 0,
        ...(variants ? { variants } : {}),
        categoryId,
        subcategoryId,
        subcategory: subName,
        updatedAt: serverTimestamp(),
      };

      if (imageUrl) {
        patch.image = imageUrl;
        const oldGallery = Array.isArray(product.gallery) ? product.gallery : [];
        if (imageUrl.startsWith("data:")) {
          // Don't duplicate a big inline image in gallery.
          patch.gallery = oldGallery.filter((g: string) => !String(g).startsWith("data:"));
        } else {
          patch.gallery = oldGallery.length > 0 ? [imageUrl, ...oldGallery.slice(1)] : [imageUrl];
        }
      }

      await updateDoc(doc(db, "products", id), patch);

      router.push("/control-room/products");
    } catch (err) {
      console.error(err);
      alert("Failed to save product");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-8 text-center text-gray-500">Loading product...</div>;
  if (!product) return <div className="p-8 text-center text-red-500">Product not found</div>;

  const finalPrice = Number(priceStr) || 0;
  const finalCost = Number(costStr) || 0;
  const unitProfit = finalPrice - finalCost;
  const margin = finalPrice > 0 ? (unitProfit / finalPrice) * 100 : 0;

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto">
      <Link href="/control-room/products" className="mb-4 inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-[#E8546B]">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6" /></svg>
        Back to Products
      </Link>

      <h1 className="font-serif text-2xl font-bold text-[#2B1A24] mb-6">Edit Product</h1>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-1">
          <div className="bg-white rounded-2xl border border-[#FAD4DD] p-4 shadow-sm">
            {imageUrl ? (
              <img src={imageUrl} alt={product.title} className="w-full aspect-square object-contain rounded-lg bg-[#FFF6F6]" />
            ) : (
              <div className="flex aspect-square w-full items-center justify-center rounded-lg bg-[#FFF6F6] text-4xl">📦</div>
            )}

            <input type="file" accept="image/*" id="product-photo" className="sr-only" onChange={handlePhoto} disabled={uploading} />
            <label
              htmlFor="product-photo"
              className={`mt-3 flex cursor-pointer items-center justify-center rounded-xl border-2 border-dashed py-2.5 text-xs font-semibold transition ${
                uploading ? "border-[#FAD4DD] text-gray-400" : "border-[#E8546B] text-[#E8546B] hover:bg-[#FFF6F6]"
              }`}
            >
              {uploading ? "Adding photo…" : "Change Photo"}
            </label>
            <p className="mt-2 text-center text-[10px] text-gray-400">JPG, PNG or WebP · up to 8 MB</p>
          </div>
        </div>

        <div className="md:col-span-2 space-y-4">
          <div className="bg-white rounded-2xl border border-[#FAD4DD] p-5 shadow-sm space-y-4">
            <div>
              <label className="block text-xs font-bold text-gray-600 mb-1">Product Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Buying Price (৳)</label>
                <input
                  type="number"
                  min={0}
                  value={costStr}
                  onChange={(e) => setCostStr(e.target.value)}
                  placeholder="What you paid"
                  className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Selling Price (৳)</label>
                <input
                  type="number"
                  min={0}
                  value={priceStr}
                  onChange={(e) => setPriceStr(e.target.value)}
                  className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm font-bold text-[#E8546B] focus:border-[#E8546B] focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] p-4 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Profit per unit</p>
                <p className={`text-lg font-bold ${unitProfit >= 0 ? "text-green-600" : "text-red-500"}`}>{formatBDT(Math.round(unitProfit))}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Margin</p>
                <p className="text-lg font-bold text-[#E8546B]">{finalPrice > 0 && finalCost > 0 ? `${margin.toFixed(1)}%` : "—"}</p>
              </div>
            </div>

            <p className="text-[11px] text-gray-500">
              Selling price is used everywhere. Every colour/size variant is scaled by the same % when you save.
            </p>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Category</label>
                <select
                  value={categoryId}
                  onChange={(e) => { setCategoryId(e.target.value); setSubcategoryId(CATEGORIES.find(c=>c.id===e.target.value)?.subcategories[0]?.slug || ""); }}
                  className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
                >
                  <option value="">Select Category</option>
                  {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Subcategory</label>
                <select
                  value={subcategoryId}
                  onChange={(e) => setSubcategoryId(e.target.value)}
                  disabled={!categoryId}
                  className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none disabled:opacity-50"
                >
                  <option value="">Select Subcategory</option>
                  {currentCategory?.subcategories.map(s => <option key={s.slug} value={s.slug}>{s.name}</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3">
            <button onClick={() => router.push("/control-room/products")} className="px-6 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-600 hover:bg-gray-50">
              Cancel
            </button>
            <button onClick={handleSave} disabled={saving || uploading} className="px-6 py-2.5 rounded-xl bg-[#E8546B] text-sm font-bold text-white shadow-md hover:bg-[#d1475e] disabled:opacity-50">
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
