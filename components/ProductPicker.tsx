"use client";

import { useEffect, useRef, useState } from "react";
import { formatBDT } from "@/lib/adminOrders";
import { imgSrc } from "@/lib/img";
import {
  createCatalogProduct,
  loadCatalog,
  searchCatalog,
  uploadCatalogImage,
  type CatalogProduct,
} from "@/lib/productStore";

type Props = {
  onPick: (product: CatalogProduct) => void;
};

function Thumb({ src }: { src: string }) {
  const [tried, setTried] = useState(0);
  if (!src || tried > 1) {
    return <span className="text-base">📦</span>;
  }
  const url = tried === 0 ? imgSrc(src) : `/api/img?u=${encodeURIComponent(src)}`;
  return (
    <img
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      className="h-full w-full object-contain"
      onError={() => setTried((t) => t + 1)}
    />
  );
}

export default function ProductPicker({ onPick }: Props) {
  const [catalog, setCatalog] = useState<CatalogProduct[]>([]);
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);

  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newBuy, setNewBuy] = useState("");
  const [newSell, setNewSell] = useState("");
  const [newImage, setNewImage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [createError, setCreateError] = useState("");
  const [savingNew, setSavingNew] = useState(false);

  const boxRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadCatalog(true).then(setCatalog).catch(() => {});
  }, []);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const results = searchCatalog(catalog, term, 12);

  const pick = (p: CatalogProduct) => {
    onPick(p);
    setTerm("");
    setOpen(false);
  };

  const openCreate = () => {
    setCreating(true);
    setNewTitle(term.trim());
    setNewBuy("");
    setNewSell("");
    setNewImage("");
    setCreateError("");
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setCreateError("");
    try {
      const url = await uploadCatalogImage(file);
      setNewImage(url);
    } catch (err: any) {
      setCreateError(err?.message || "Image upload failed");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const saveNew = async () => {
    setCreateError("");
    if (!newTitle.trim()) return setCreateError("Product name is required");
    const sell = Number(newSell);
    if (!Number.isFinite(sell) || sell <= 0) return setCreateError("Enter a selling price");

    setSavingNew(true);
    try {
      const created = await createCatalogProduct({
        title: newTitle,
        price: sell,
        costPrice: Number(newBuy) || 0,
        image: newImage,
      });
      setCatalog((prev) => [created, ...prev]);
      pick(created);
      setCreating(false);
    } catch (err: any) {
      setCreateError(err?.message || "Could not save product");
    } finally {
      setSavingNew(false);
    }
  };

  return (
    <div ref={boxRef} className="relative mb-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <input
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              setOpen(true);
            }}
            onFocus={() => {
              setOpen(true);
              loadCatalog(true).then(setCatalog).catch(() => {});
            }}
            placeholder="Search saved product… type 2–3 letters (e.g. 'heater' or 'men sho')"
            className="w-full rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] py-2.5 pl-9 pr-3 text-sm focus:border-[#E8546B] focus:outline-none"
          />
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A88F92]" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="rounded-xl border border-[#E8546B] bg-white px-4 py-2.5 text-xs font-bold text-[#E8546B] transition hover:bg-[#FFF6F6]"
        >
          ＋ New Product
        </button>
      </div>

      {open && !creating && (
        <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-xl border border-[#FAD4DD] bg-white shadow-xl">
          <div className="max-h-72 overflow-y-auto">
            {results.length === 0 && (
              <div className="px-4 py-4 text-center text-xs text-[#A88F92]">
                No product found{term.trim() ? ` for “${term.trim()}”` : ""}.
                <button
                  type="button"
                  onClick={openCreate}
                  className="ml-2 font-bold text-[#E8546B] underline"
                >
                  Create it
                </button>
              </div>
            )}

            {results.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => pick(p)}
                className="flex w-full items-center gap-3 border-b border-[#FAD4DD]/50 px-3 py-2.5 text-left transition last:border-b-0 hover:bg-[#FFF6F6]"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] p-0.5">
                  <Thumb src={p.image} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-[#2B1A24]">{p.title || "Untitled"}</p>
                  <p className="text-[11px] text-[#6B5558]">
                    Sell {formatBDT(p.price)} · Buy {formatBDT(p.costPrice || 0)}
                  </p>
                </div>
                <span className="shrink-0 rounded-lg bg-[#E8546B] px-3 py-1.5 text-[11px] font-bold text-white">
                  + Add
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {creating && (
        <div className="absolute z-50 mt-2 w-full max-w-md rounded-2xl border border-[#FAD4DD] bg-white p-4 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-bold text-[#2B1A24]">New product</p>
            <button type="button" onClick={() => setCreating(false)} className="text-lg text-[#A88F92] hover:text-[#E8546B]">✕</button>
          </div>

          <div className="flex gap-3">
            <div className="flex-shrink-0">
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-[#FAD4DD] bg-[#FFF6F6] text-center text-[10px] font-semibold text-[#A88F92] hover:border-[#E8546B]"
              >
                {uploading ? (
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#E8546B] border-t-transparent" />
                ) : newImage ? (
                  <Thumb src={newImage} />
                ) : (
                  <span>+ Photo</span>
                )}
              </button>
            </div>

            <div className="flex-1 space-y-2">
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Product name"
                className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2 text-sm focus:border-[#E8546B] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  value={newBuy}
                  onChange={(e) => setNewBuy(e.target.value)}
                  placeholder="Buying ৳"
                  className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2 text-sm focus:border-[#E8546B] focus:outline-none"
                />
                <input
                  type="number"
                  min={0}
                  value={newSell}
                  onChange={(e) => setNewSell(e.target.value)}
                  placeholder="Selling ৳"
                  className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2 text-sm focus:border-[#E8546B] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {Number(newSell) > 0 && (
            <p className="mt-2 text-[11px] text-[#6B5558]">
              Profit per unit:{" "}
              <span className="font-bold text-green-600">
                {formatBDT(Math.round((Number(newSell) || 0) - (Number(newBuy) || 0)))}
              </span>
            </p>
          )}

          {createError && <p className="mt-2 text-[11px] text-red-500">{createError}</p>}

          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setCreating(false)} className="rounded-lg border border-[#FAD4DD] px-3 py-2 text-xs font-semibold text-[#6B5558]">
              Cancel
            </button>
            <button
              type="button"
              onClick={saveNew}
              disabled={savingNew || uploading}
              className="rounded-lg bg-[#E8546B] px-4 py-2 text-xs font-bold text-white hover:bg-[#d1475e] disabled:opacity-50"
            >
              {savingNew ? "Saving…" : "Save & Add to Order"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
