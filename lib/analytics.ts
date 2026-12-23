// lib/analytics.ts
// Everything the Business screen needs: fetch + compute + CSV.
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import { db } from "./firebase";
import type { Order } from "./OrderContext";

export type Expense = {
  id?: string;
  title: string;
  amount: number;
  category?: string;
  date: number; // ms timestamp — used for bucketing
  note?: string;
};

export type RawProduct = {
  id: string;
  title: string;
  price: number;
  costPrice?: number;
  stockCount?: number;
  stock?: number;
  image?: string;
  categoryId?: string;
};

export const EXPENSE_CATEGORIES = ["Ads", "Delivery", "Packaging", "Rent", "Salary", "Other"];

// ---------- date helpers ----------

export function startOfDay(d: Date = new Date()): number {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

export function startOfWeek(d: Date = new Date()): number {
  const x = new Date(d);
  const day = x.getDay();
  const diff = x.getDate() - day + (day === 0 ? -6 : 1);
  x.setDate(diff);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

export function startOfMonth(d: Date = new Date()): number {
  const x = new Date(d);
  x.setDate(1);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

export function startOfYear(d: Date = new Date()): number {
  return new Date(d.getFullYear(), 0, 1).getTime();
}

// ---------- fetchers ----------

export async function fetchAllOrders(): Promise<Order[]> {
  try {
    const q = query(collection(db, "orders"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as Order[];
  } catch (err) {
    console.error("fetchAllOrders failed:", err);
    return [];
  }
}

export async function fetchRawProducts(): Promise<RawProduct[]> {
  try {
    const snap = await getDocs(collection(db, "products"));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as RawProduct[];
  } catch (err) {
    console.error("fetchRawProducts failed:", err);
    return [];
  }
}

export async function fetchExpenses(): Promise<Expense[]> {
  try {
    const snap = await getDocs(collection(db, "expenses"));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as Expense[];
    list.sort((a, b) => (b.date || 0) - (a.date || 0));
    return list;
  } catch (err) {
    console.error("fetchExpenses failed:", err);
    return [];
  }
}

export async function addExpense(input: Omit<Expense, "id">): Promise<void> {
  await addDoc(collection(db, "expenses"), {
    ...input,
    createdAt: serverTimestamp(),
  });
}

export async function deleteExpense(id: string): Promise<void> {
  await deleteDoc(doc(db, "expenses", id));
}

/** Updates cost price and/or stock on a product. */
export async function saveProductCost(id: string, patch: { costPrice?: number; stock?: number }): Promise<void> {
  await updateDoc(doc(db, "products", id), { ...patch, updatedAt: Date.now() });
}

// ---------- profit engine ----------

export type Summary = {
  orders: number;
  itemsSold: number;
  revenue: number;      // order.total (includes shipping + services)
  itemRevenue: number;  // sum of price × qty
  shipping: number;
  cost: number;
  expenses: number;
  grossProfit: number;  // revenue − cost − shipping
  netProfit: number;    // gross − expenses
  marginPct: number | null;
  aov: number;
  paid: number;
  due: number;
  ordersMissingCost: number;
};

/** productId → cost (only products that actually have a cost) */
export function costMapFromProducts(products: RawProduct[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const p of products) {
    const c = Number(p.costPrice);
    if (Number.isFinite(c) && c > 0) map[p.id] = c;
  }
  return map;
}

/** Cost of one order line: explicit cost on the order wins, else the product's cost. */
export function lineCost(item: any, productCosts: Record<string, number>): number {
  const own = Number(item?.costPrice);
  if (Number.isFinite(own) && own > 0) return own;
  const fromProduct = productCosts[String(item?.productId || "")];
  return Number.isFinite(fromProduct) ? fromProduct : 0;
}

export function summarize(
  orders: Order[],
  productCosts: Record<string, number>,
  expenses: Expense[]
): Summary {
  let revenue = 0, itemRevenue = 0, shipping = 0, cost = 0, itemsSold = 0, paid = 0, due = 0;
  let ordersMissingCost = 0;

  for (const o of orders) {
    revenue += Number(o.total) || 0;
    itemRevenue += Number(o.subtotal) || 0;
    shipping += Number(o.shipping) || 0;
    paid += Number(o.paidAmount) || 0;
    due += Math.max(0, (Number(o.total) || 0) - (Number(o.paidAmount) || 0));

    let orderHasMissing = false;
    for (const it of o.items ?? []) {
      const q = Number(it.quantity) || 0;
      itemsSold += q;
      const c = lineCost(it, productCosts);
      if (c <= 0 && (Number(it.price) || 0) > 0) orderHasMissing = true;
      cost += c * q;
    }
    if (orderHasMissing) ordersMissingCost++;
  }

  const exp = expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const grossProfit = revenue - cost - shipping;
  const netProfit = grossProfit - exp;
  const marginPct = revenue > 0 ? Math.round((netProfit / revenue) * 1000) / 10 : null;

  return {
    orders: orders.length,
    itemsSold,
    revenue,
    itemRevenue,
    shipping,
    cost,
    expenses: exp,
    grossProfit,
    netProfit,
    marginPct,
    aov: orders.length ? revenue / orders.length : 0,
    paid,
    due,
    ordersMissingCost,
  };
}

// ---------- buckets / charts ----------

export type Bucket = { start: number; end: number; label: string };

export function buildBuckets(mode: "day" | "week" | "month", count: number, now: Date = new Date()): Bucket[] {
  const out: Bucket[] = [];
  if (mode === "day") {
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const start = startOfDay(d);
      const next = new Date(d);
      next.setDate(next.getDate() + 1);
      out.push({
        start,
        end: startOfDay(next),
        label: d.toLocaleDateString("en-US", { weekday: "short" }),
      });
    }
  } else if (mode === "week") {
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i * 7);
      const start = startOfWeek(d);
      const next = new Date(start);
      next.setDate(next.getDate() + 7);
      out.push({
        start,
        end: next.getTime(),
        label: new Date(start).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }),
      });
    }
  } else {
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const start = d.getTime();
      const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
      out.push({
        start,
        end: next.getTime(),
        label: d.toLocaleDateString("en-US", { month: "short", year: "2-digit" }),
      });
    }
  }
  return out;
}

export type SeriesPoint = { label: string; start: number; revenue: number; cost: number; profit: number; orders: number; expenses: number };

export function buildSeries(
  mode: "day" | "week" | "month",
  count: number,
  orders: Order[],
  productCosts: Record<string, number>,
  expenses: Expense[]
): SeriesPoint[] {
  const buckets = buildBuckets(mode, count);
  return buckets.map((b) => {
    const inRange = orders.filter((o) => o.createdAt >= b.start && o.createdAt < b.end);
    const expInRange = expenses.filter((e) => e.date >= b.start && e.date < b.end);
    const s = summarize(inRange, productCosts, expInRange);
    return { label: b.label, start: b.start, revenue: s.revenue, cost: s.cost, profit: s.netProfit, orders: s.orders, expenses: s.expenses };
  });
}

export type TopProduct = { key: string; title: string; qty: number; revenue: number; profit: number; missingCost: boolean };

export function topProducts(orders: Order[], productCosts: Record<string, number>, limit = 5): TopProduct[] {
  const map = new Map<string, TopProduct>();
  for (const o of orders) {
    for (const it of o.items ?? []) {
      const key = String(it.productId || it.title || "unknown");
      const q = Number(it.quantity) || 0;
      const rev = (Number(it.price) || 0) * q;
      const c = lineCost(it, productCosts);
      const row = map.get(key) || { key, title: it.title || "Product", qty: 0, revenue: 0, profit: 0, missingCost: false };
      row.qty += q;
      row.revenue += rev;
      row.profit += (Number(it.price) || 0) * q - c * q;
      if (c <= 0 && (Number(it.price) || 0) > 0) row.missingCost = true;
      map.set(key, row);
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, limit);
}

// ---------- CSV ----------

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function downloadOrdersCsv(orders: Order[], productCosts: Record<string, number>): void {
  const header = ["Order ID", "Date", "Status", "Customer", "Phone", "Items", "Subtotal", "Shipping", "Total", "Cost", "Profit", "Paid", "Due"];
  const lines = [header.join(",")];
  for (const o of orders) {
    let cost = 0;
    let itemsText = "";
    for (const it of o.items ?? []) {
      const q = Number(it.quantity) || 0;
      cost += lineCost(it, productCosts) * q;
      itemsText += `${it.title || "Item"} x${q}; `;
    }
    lines.push(
      [
        csvCell(o.id),
        csvCell(new Date(o.createdAt).toISOString().slice(0, 10)),
        csvCell(o.status),
        csvCell(o.address?.name || ""),
        csvCell(o.address?.phone || ""),
        csvCell(itemsText.trim()),
        Number(o.subtotal) || 0,
        Number(o.shipping) || 0,
        Number(o.total) || 0,
        Math.round(cost),
        Math.round((Number(o.total) || 0) - cost - (Number(o.shipping) || 0)),
        Number(o.paidAmount) || 0,
        Math.max(0, (Number(o.total) || 0) - (Number(o.paidAmount) || 0)),
      ].join(",")
    );
  }
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `orders-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
