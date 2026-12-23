"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatBDT } from "@/lib/adminOrders";
import { imgSrc } from "@/lib/img";
import { CATEGORIES } from "@/lib/categories";
import { createCatalogProduct, uploadCatalogImage } from "@/lib/productStore";
import type { Order } from "@/lib/OrderContext";
import {
  addExpense,
  buildSeries,
  costMapFromProducts,
  deleteExpense,
  downloadOrdersCsv,
  EXPENSE_CATEGORIES,
  fetchAllOrders,
  fetchExpenses,
  fetchRawProducts,
  saveProductCost,
  startOfMonth,
  startOfWeek,
  startOfYear,
  startOfDay,
  summarize,
  topProducts,
  type Expense,
  type RawProduct,
} from "@/lib/analytics";

type RangeKey = "today" | "week" | "month" | "year" | "all";
const RANGES: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "year", label: "This year" },
  { key: "all", label: "All time" },
];

function rangeStart(key: RangeKey): number {
  if (key === "today") return startOfDay();
  if (key === "week") return startOfWeek();
  if (key === "month") return startOfMonth();
  if (key === "year") return startOfYear();
  return 0;
}

export default function BusinessPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<RawProduct[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<RangeKey>("month");
  const [toast, setToast] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 2400);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [o, p, e] = await Promise.all([fetchAllOrders(), fetchRawProducts(), fetchExpenses()]);
      setOrders(o);
      setProducts(p);
      setExpenses(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const productCosts = useMemo(() => costMapFromProducts(products), [products]);

  const from = rangeStart(range);
  const inRangeOrders = useMemo(() => orders.filter((o) => o.createdAt >= from), [orders, from]);
  const inRangeExpenses = useMemo(() => expenses.filter((e) => e.date >= from), [expenses, from]);
  const summary = useMemo(() => summarize(inRangeOrders, productCosts, inRangeExpenses), [inRangeOrders, productCosts, inRangeExpenses]);

  const last7 = useMemo(() => buildSeries("day", 7, orders, productCosts, expenses), [orders, productCosts, expenses]);
  const last6Months = useMemo(() => buildSeries("month", 6, orders, productCosts, expenses), [orders, productCosts, expenses]);
  const last8Weeks = useMemo(() => buildSeries("week", 8, orders, productCosts, expenses), [orders, productCosts, expenses]);
  const top = useMemo(() => topProducts(inRangeOrders, productCosts, 6), [inRangeOrders, productCosts]);

  const maxChart = Math.max(...last7.map((d) => Math.max(d.revenue, d.profit, 1)), 1);

  const [expTitle, setExpTitle] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [expCat, setExpCat] = useState(EXPENSE_CATEGORIES[0]);
  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10));

  const handleAddExpense = async () => {
    const amount = Number(expAmount);
    if (!expTitle.trim() || !Number.isFinite(amount) || amount <= 0) {
      showToast("Enter a title and a valid amount");
      return;
    }
    try {
      await addExpense({
        title: expTitle.trim(),
        amount,
        category: expCat,
        date: new Date(expDate + "T12:00:00").getTime(),
      });
      setExpTitle("");
      setExpAmount("");
      showToast("Expense added");
      loadAll();
    } catch (err: any) {
      showToast(err?.message || "Could not add expense");
    }
  };

  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#E8546B]/40 bg-white px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#E8546B] shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-[#E8546B]" />
            Business Manager
          </div>
          <h1 className="mt-3 font-serif text-2xl font-bold text-[#2B1A24] md:text-3xl">Profit, Sales &amp; Reports</h1>
          <p className="mt-1 text-sm text-[#6B5558]">
            Revenue, real profit, expenses and reports — all computed from your orders.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => downloadOrdersCsv(inRangeOrders, productCosts)}
            className="rounded-xl bg-[#E8546B] px-4 py-2.5 text-sm font-semibold text-white shadow-md transition hover:bg-[#d1475e]"
          >
            Export CSV
          </button>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {RANGES.map((r) => (
          <button
            key={r.key}
            onClick={() => setRange(r.key)}
            className={`rounded-full px-4 py-2 text-xs font-bold transition ${
              range === r.key
                ? "bg-[#E8546B] text-white shadow-sm"
                : "border border-[#FAD4DD] bg-white text-[#6B5558] hover:border-[#E8546B] hover:text-[#E8546B]"
            }`}
          >
            {r.label}
          </button>
        ))}
        {loading && <span className="self-center text-xs text-[#A88F92]">Loading…</span>}
      </div>

      {summary.ordersMissingCost > 0 && (
        <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
          ⚠️ {summary.ordersMissingCost} order(s) in this period have products with no cost price set.
          Profit for those lines is counted as full price. Set the cost in the <b>Product Costs</b> section below for accurate numbers.
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Revenue" value={formatBDT(summary.revenue)} hint={`${summary.orders} orders · AOV ${formatBDT(Math.round(summary.aov))}`} tone="rose" />
        <Kpi label="Cost of goods" value={formatBDT(summary.cost)} hint={`${summary.itemsSold} units sold`} />
        <Kpi label="Shipping" value={formatBDT(summary.shipping)} hint="charged to customer" />
        <Kpi label="Expenses" value={formatBDT(summary.expenses)} hint="ads, delivery, rent…" />
        <Kpi
          label="Net profit"
          value={formatBDT(summary.netProfit)}
          hint={summary.marginPct === null ? "—" : `margin ${summary.marginPct}%`}
          tone={summary.netProfit >= 0 ? "green" : "red"}
        />
        <Kpi label="Cash" value={formatBDT(summary.paid)} hint={`due ${formatBDT(summary.due)}`} tone={summary.due > 0 ? "amber" : "green"} />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-3xl border border-[#FAD4DD] bg-white p-6 shadow-sm lg:col-span-2">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h3 className="font-serif text-lg font-bold text-[#2B1A24]">Revenue vs Profit — last 7 days</h3>
              <p className="text-xs text-[#6B5558]">Pink = revenue · Green = net profit</p>
            </div>
            <span className="text-xs font-bold text-[#E8546B]">
              Total {formatBDT(last7.reduce((s, d) => s + d.revenue, 0))}
            </span>
          </div>
          <div className="flex h-[210px] items-end justify-between gap-2 md:gap-4">
            {last7.map((d, i) => (
              <div key={i} className="group flex flex-1 flex-col items-center gap-1">
                <div className="relative flex h-full w-full items-end justify-center gap-1">
                  <div className="absolute -top-7 z-10 whitespace-nowrap rounded bg-[#2B1A24] px-2 py-1 text-[10px] font-bold text-white opacity-0 transition-opacity group-hover:opacity-100">
                    {formatBDT(d.revenue)} / {formatBDT(d.profit)}
                  </div>
                  <div
                    className="w-1/2 max-w-[18px] rounded-t-lg bg-gradient-to-t from-[#E8546B] to-[#FF8B9A]"
                    style={{ height: `${Math.max((d.revenue / maxChart) * 100, 2)}%` }}
                  />
                  <div
                    className="w-1/2 max-w-[18px] rounded-t-lg bg-gradient-to-t from-green-600 to-green-400"
                    style={{ height: `${Math.max((Math.max(d.profit, 0) / maxChart) * 100, 1)}%` }}
                  />
                </div>
                <span className="text-[10px] font-bold uppercase text-[#A88F92]">{d.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-3xl border border-[#FAD4DD] bg-white p-6 shadow-sm">
          <h3 className="mb-4 font-serif text-lg font-bold text-[#2B1A24]">Top Products</h3>
          {top.length === 0 ? (
            <p className="text-xs text-[#6B5558]">No sales in this period.</p>
          ) : (
            <div className="space-y-3">
              {top.map((p, i) => (
                <div key={p.key} className="flex items-center gap-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FFF6F6] text-[11px] font-bold text-[#E8546B]">{i + 1}</div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-[#2B1A24]">{p.title}</p>
                    <p className="text-[11px] text-[#6B5558]">
                      {p.qty} sold · {formatBDT(Math.round(p.revenue))}
                    </p>
                  </div>
                  <div className="text-right text-xs font-bold text-green-600">
                    {p.missingCost ? <span className="text-amber-600">—</span> : `+${formatBDT(Math.round(p.profit))}`}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ProfitCalculator />
        <ReportsCard weeks={last8Weeks} months={last6Months} />
      </div>

      <ProductCosts
        products={products}
        productCosts={productCosts}
        onAdd={() => setAddOpen(true)}
        onSaved={() => {
          showToast("Saved");
        }}
        reload={loadAll}
      />

      <div className="mt-6 rounded-3xl border border-[#FAD4DD] bg-white p-6 shadow-sm">
        <h3 className="mb-1 font-serif text-lg font-bold text-[#2B1A24]">Expenses</h3>
        <p className="mb-4 text-xs text-[#6B5558]">Ads, delivery, packaging, rent, salary — anything that is not the product cost.</p>

        <div className="mb-4 grid grid-cols-1 gap-2 md:grid-cols-5">
          <input
            value={expTitle}
            onChange={(e) => setExpTitle(e.target.value)}
            placeholder="What did you pay for?"
            className="rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none md:col-span-2"
          />
          <input
            type="number"
            min={0}
            value={expAmount}
            onChange={(e) => setExpAmount(e.target.value)}
            placeholder="Amount ৳"
            className="rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
          />
          <select
            value={expCat}
            onChange={(e) => setExpCat(e.target.value)}
            className="rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
          >
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <div className="flex gap-2">
            <input
              type="date"
              value={expDate}
              onChange={(e) => setExpDate(e.target.value)}
              className="min-w-0 flex-1 rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] px-2 py-2.5 text-xs focus:border-[#E8546B] focus:outline-none"
            />
            <button
              onClick={handleAddExpense}
              className="rounded-xl bg-[#E8546B] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#d1475e]"
            >
              Add
            </button>
          </div>
        </div>

        <div className="max-h-72 divide-y divide-[#FAD4DD]/60 overflow-y-auto">
          {expenses.length === 0 && <p className="py-6 text-center text-sm text-[#A88F92]">No expenses recorded yet.</p>}
          {expenses.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#2B1A24]">{e.title}</p>
                <p className="text-[11px] text-[#A88F92]">
                  {new Date(e.date).toLocaleDateString("en-GB")} · {e.category || "Other"}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-bold text-[#C0264F]">−{formatBDT(e.amount)}</span>
                <button
                  onClick={async () => {
                    if (!e.id) return;
                    if (!confirm("Delete this expense?")) return;
                    await deleteExpense(e.id);
                    loadAll();
                  }}
                  className="text-xs font-bold text-[#A88F92] hover:text-red-500"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {addOpen && (
        <AddProductModal
          onClose={() => setAddOpen(false)}
          onAdded={() => {
            setAddOpen(false);
            showToast("Product added");
            loadAll();
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-[9999] -translate-x-1/2 rounded-xl bg-[#2B1A24] px-5 py-3 text-sm font-semibold text-white shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

function AddProductModal({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [title, setTitle] = useState("");
  const [buy, setBuy] = useState("");
  const [sell, setSell] = useState("");
  const [catId, setCatId] = useState("");
  const [subSlug, setSubSlug] = useState("");
  const [image, setImage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const cat = CATEGORIES.find((c) => c.id === catId);

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErr("");
    try {
      const url = await uploadCatalogImage(file);
      setImage(url);
    } catch (er: any) {
      setErr(er?.message || "Image upload failed");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const save = async () => {
    setErr("");
    if (!title.trim()) return setErr("Product name is required");
    const sellNum = Number(sell);
    if (!Number.isFinite(sellNum) || sellNum <= 0) return setErr("Enter a selling price");
    setSaving(true);
    try {
      const subName = cat?.subcategories.find((s) => s.slug === subSlug)?.name || "";
      await createCatalogProduct({
        title: title.trim(),
        price: sellNum,
        costPrice: Number(buy) || 0,
        image,
        categoryId: catId,
        subcategory: subName,
      });
      onAdded();
    } catch (er: any) {
      setErr(er?.message || "Could not save product");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl border border-[#FAD4DD] bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-serif text-xl font-bold text-[#2B1A24]">Add Product</h3>
          <button onClick={onClose} className="text-2xl leading-none text-[#A88F92] hover:text-[#E8546B]">✕</button>
        </div>

        <div className="flex gap-4">
          <div className="flex-shrink-0">
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handlePhoto} />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-[#FAD4DD] bg-[#FFF6F6] text-xs font-semibold text-[#A88F92] hover:border-[#E8546B]"
            >
              {uploading ? (
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#E8546B] border-t-transparent" />
              ) : image ? (
                <img src={imgSrc(image)} alt="" className="h-full w-full object-contain" />
              ) : (
                <span>+ Photo</span>
              )}
            </button>
          </div>

          <div className="flex-1 space-y-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Product name"
              className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#6B5558]">Buying price ৳</label>
                <input
                  type="number"
                  min={0}
                  value={buy}
                  onChange={(e) => setBuy(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#6B5558]">Selling price ৳</label>
                <input
                  type="number"
                  min={0}
                  value={sell}
                  onChange={(e) => setSell(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#6B5558]">Category</label>
            <select
              value={catId}
              onChange={(e) => { setCatId(e.target.value); setSubSlug(""); }}
              className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none"
            >
              <option value="">No category</option>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#6B5558]">Subcategory</label>
            <select
              value={subSlug}
              onChange={(e) => setSubSlug(e.target.value)}
              disabled={!catId}
              className="w-full rounded-lg border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2.5 text-sm focus:border-[#E8546B] focus:outline-none disabled:opacity-50"
            >
              <option value="">—</option>
              {cat?.subcategories.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
            </select>
          </div>
        </div>

        {Number(sell) > 0 && (
          <p className="mt-3 text-xs text-[#6B5558]">
            Profit per unit:{" "}
            <span className={`font-bold ${Number(sell) - (Number(buy) || 0) >= 0 ? "text-green-600" : "text-red-500"}`}>
              {formatBDT(Math.round(Number(sell) - (Number(buy) || 0)))}
            </span>
          </p>
        )}

        {err && <p className="mt-3 text-xs text-red-500">{err}</p>}

        <div className="mt-5 flex justify-end gap-3">
          <button onClick={onClose} className="rounded-xl border border-[#FAD4DD] bg-white px-5 py-2.5 text-sm font-semibold text-[#6B5558]">Cancel</button>
          <button
            onClick={save}
            disabled={saving || uploading}
            className="rounded-xl bg-[#E8546B] px-5 py-2.5 text-sm font-bold text-white shadow-md hover:bg-[#d1475e] disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save Product"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "green" | "red" | "amber" | "rose" }) {
  const cls =
    tone === "green" ? "text-green-600" : tone === "red" ? "text-[#C0264F]" : tone === "amber" ? "text-amber-600" : tone === "rose" ? "text-[#E8546B]" : "text-[#2B1A24]";
  return (
    <div className="rounded-2xl border border-[#FAD4DD] bg-white p-4 shadow-sm">
      <p className="text-[10px] font-bold uppercase tracking-wider text-[#A88F92]">{label}</p>
      <p className={`mt-1 text-lg font-bold ${cls}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[10px] text-[#A88F92]">{hint}</p>}
    </div>
  );
}

function ProfitCalculator() {
  const [price, setPrice] = useState("1000");
  const [cost, setCost] = useState("600");
  const [shipping, setShipping] = useState("80");
  const [other, setOther] = useState("40");
  const [qty, setQty] = useState("10");
  const [target, setTarget] = useState("30");

  const n = (s: string) => Number(s) || 0;
  const unitCost = n(cost) + n(shipping) + n(other);
  const unitProfit = n(price) - unitCost;
  const totalProfit = unitProfit * n(qty);
  const margin = n(price) > 0 ? (unitProfit / n(price)) * 100 : 0;
  const targetPct = n(target);
  const suggested = targetPct < 100 ? unitCost / (1 - targetPct / 100) : 0;

  return (
    <div className="rounded-3xl border border-[#FAD4DD] bg-white p-6 shadow-sm">
      <h3 className="mb-1 font-serif text-lg font-bold text-[#2B1A24]">Profit Calculator</h3>
      <p className="mb-4 text-xs text-[#6B5558]">Quick what-if — change any number and see the result instantly.</p>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <MiniInput label="Selling price ৳" value={price} onChange={setPrice} />
        <MiniInput label="Buying cost ৳" value={cost} onChange={setCost} />
        <MiniInput label="Shipping ৳" value={shipping} onChange={setShipping} />
        <MiniInput label="Other cost ৳" value={other} onChange={setOther} />
        <MiniInput label="Quantity" value={qty} onChange={setQty} />
        <MiniInput label="Target margin %" value={target} onChange={setTarget} />
      </div>

      <div className="mt-4 grid grid-cols-3 gap-3 rounded-2xl bg-[#FFF6F6] p-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#A88F92]">Profit / unit</p>
          <p className={`text-lg font-bold ${unitProfit >= 0 ? "text-green-600" : "text-red-500"}`}>{formatBDT(Math.round(unitProfit))}</p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#A88F92]">Total profit</p>
          <p className={`text-lg font-bold ${totalProfit >= 0 ? "text-green-600" : "text-red-500"}`}>{formatBDT(Math.round(totalProfit))}</p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#A88F92]">Margin</p>
          <p className="text-lg font-bold text-[#E8546B]">{margin.toFixed(1)}%</p>
        </div>
      </div>

      {suggested > 0 && (
        <p className="mt-3 text-xs text-[#6B5558]">
          To hit {targetPct}% margin, price at{" "}
          <span className="font-bold text-[#2B1A24]">{formatBDT(Math.round(suggested))}</span>
        </p>
      )}
    </div>
  );
}

function MiniInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#6B5558]">{label}</label>
      <input
        type="number"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2 text-sm focus:border-[#E8546B] focus:outline-none"
      />
    </div>
  );
}

function ReportsCard({ weeks, months }: { weeks: any[]; months: any[] }) {
  const [tab, setTab] = useState<"week" | "month">("week");
  const rows = tab === "week" ? weeks : months;
  return (
    <div className="rounded-3xl border border-[#FAD4DD] bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="font-serif text-lg font-bold text-[#2B1A24]">Sales Reports</h3>
        <div className="flex gap-1 rounded-full border border-[#FAD4DD] p-1">
          <button onClick={() => setTab("week")} className={`rounded-full px-3 py-1 text-[11px] font-bold ${tab === "week" ? "bg-[#E8546B] text-white" : "text-[#6B5558]"}`}>Weekly</button>
          <button onClick={() => setTab("month")} className={`rounded-full px-3 py-1 text-[11px] font-bold ${tab === "month" ? "bg-[#E8546B] text-white" : "text-[#6B5558]"}`}>Monthly</button>
        </div>
      </div>
      <div className="max-h-72 overflow-y-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wider text-[#A88F92]">
            <tr>
              <th className="py-2 font-bold">{tab === "week" ? "Week of" : "Month"}</th>
              <th className="py-2 text-right font-bold">Orders</th>
              <th className="py-2 text-right font-bold">Revenue</th>
              <th className="py-2 text-right font-bold">Profit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-[#FAD4DD]/50">
                <td className="py-2 font-semibold text-[#2B1A24]">{r.label}</td>
                <td className="py-2 text-right text-[#6B5558]">{r.orders}</td>
                <td className="py-2 text-right font-semibold text-[#2B1A24]">{formatBDT(Math.round(r.revenue))}</td>
                <td className={`py-2 text-right font-bold ${r.profit >= 0 ? "text-green-600" : "text-red-500"}`}>{formatBDT(Math.round(r.profit))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProductCosts({
  products,
  onAdd,
  onSaved,
  reload,
}: {
  products: RawProduct[];
  productCosts: Record<string, number>;
  onAdd: () => void;
  onSaved: () => void;
  reload: () => void;
}) {
  const [search, setSearch] = useState("");
  const [edits, setEdits] = useState<Record<string, { cost?: string; stock?: string }>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) =>
      !q ? true : (p.title || "").toLowerCase().includes(q) || p.id.toLowerCase().includes(q)
    );
    list.sort((a, b) => Number(!!a.costPrice) - Number(!!b.costPrice));
    return list;
  }, [products, search]);

  const missing = products.filter((p) => !(Number(p.costPrice) > 0)).length;

  const save = async (p: RawProduct) => {
    const e = edits[p.id] || {};
    const cost = e.cost !== undefined ? Number(e.cost) : Number(p.costPrice) || 0;
    const stock = e.stock !== undefined ? Number(e.stock) : (Number(p.stock) || Number(p.stockCount) || 0);
    setSavingId(p.id);
    try {
      await saveProductCost(p.id, { costPrice: cost, stock });
      setEdits((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      onSaved();
      reload();
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="rounded-3xl border border-[#FAD4DD] bg-white p-6 shadow-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-serif text-lg font-bold text-[#2B1A24]">Product Costs</h3>
          <p className="text-xs text-[#6B5558]">
            Cost price drives every profit number on this page. {missing > 0 ? `${missing} product(s) still have no cost.` : "All products have a cost."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search product…"
            className="w-56 rounded-xl border border-[#FAD4DD] bg-[#FFF6F6] px-3 py-2 text-sm focus:border-[#E8546B] focus:outline-none"
          />
          <button
            type="button"
            onClick={onAdd}
            className="rounded-xl bg-[#E8546B] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#d1475e]"
          >
            ＋ Add Product
          </button>
        </div>
      </div>

      <div className="max-h-[520px] overflow-auto">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="sticky top-0 bg-[#FFF6F6] text-[10px] uppercase tracking-wider text-[#6B5558]">
            <tr>
              <th className="px-3 py-2 font-bold">Product</th>
              <th className="px-3 py-2 text-right font-bold">Sell price</th>
              <th className="px-3 py-2 text-right font-bold">Cost ৳</th>
              <th className="px-3 py-2 text-right font-bold">Margin</th>
              <th className="px-3 py-2 text-right font-bold">Stock</th>
              <th className="px-3 py-2 text-right font-bold"></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => {
              const e = edits[p.id] || {};
              const costVal = e.cost !== undefined ? e.cost : p.costPrice ? String(p.costPrice) : "";
              const stockVal = e.stock !== undefined ? e.stock : String(Number(p.stock) || Number(p.stockCount) || 0);
              const c = Number(costVal) || 0;
              const price = Number(p.price) || 0;
              const margin = price > 0 && c > 0 ? Math.round(((price - c) / price) * 1000) / 10 : null;
              const dirty = e.cost !== undefined || e.stock !== undefined;
              return (
                <tr key={p.id} className="border-t border-[#FAD4DD]/50">
                  <td className="max-w-[300px] px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#FAD4DD] bg-[#FFF6F6]">
                        {p.image ? (
                          <img src={imgSrc(p.image)} alt="" referrerPolicy="no-referrer" className="h-full w-full object-contain" />
                        ) : (
                          <span className="text-base">📦</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#2B1A24]">{p.title || "Untitled"}</p>
                        <p className="text-[10px] text-[#A88F92]">#{p.id}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold text-[#2B1A24]">{formatBDT(price)}</td>
                  <td className="px-3 py-2 text-right">
                    <input
                      type="number"
                      min={0}
                      value={costVal}
                      onChange={(ev) => setEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], cost: ev.target.value } }))}
                      placeholder="0"
                      className={`w-24 rounded-lg border px-2 py-1 text-right text-xs focus:outline-none ${
                        c > 0 ? "border-[#FAD4DD] bg-white" : "border-amber-300 bg-amber-50"
                      }`}
                    />
                  </td>
                  <td className={`px-3 py-2 text-right font-bold ${margin === null ? "text-[#A88F92]" : margin >= 30 ? "text-green-600" : margin >= 10 ? "text-amber-600" : "text-red-500"}`}>
                    {margin === null ? "—" : `${margin}%`}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <input
                      type="number"
                      min={0}
                      value={stockVal}
                      onChange={(ev) => setEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], stock: ev.target.value } }))}
                      className="w-20 rounded-lg border border-[#FAD4DD] bg-white px-2 py-1 text-right text-xs focus:outline-none"
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {dirty && (
                      <button
                        onClick={() => save(p)}
                        disabled={savingId === p.id}
                        className="rounded-lg bg-[#E8546B] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#d1475e] disabled:opacity-50"
                      >
                        {savingId === p.id ? "…" : "Save"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-10 text-center text-sm text-[#A88F92]">No products found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
