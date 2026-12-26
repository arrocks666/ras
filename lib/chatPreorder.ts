// lib/chatPreorder.ts
// Saves "customer wants this product, not in store → pre-order/import" requests.
import { addDoc, collection, doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { db } from "./firebase";

export type PreorderInput = {
  productName?: string;
  description?: string;
  keywords?: string[];
  lensTitles?: string[];
  image?: string;
  sessionId?: string;
  page?: string;
  user?: { uid?: string; name?: string; phone?: string } | null;
};

export async function recordPreorderRequest(input: PreorderInput): Promise<string | null> {
  try {
    const ref = await addDoc(collection(db, "preorder_requests"), {
      productName: String(input.productName || "").slice(0, 160),
      description: String(input.description || "").slice(0, 400),
      keywords: (input.keywords || []).slice(0, 10),
      lensTitles: (input.lensTitles || []).slice(0, 6),
      image: input.image ? input.image.slice(0, 500_000) : "",
      sessionId: input.sessionId || "",
      page: input.page || "",
      uid: input.user?.uid || "",
      name: input.user?.name || "",
      phone: input.user?.phone || "",
      status: "new",
      createdAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    console.warn("[chatPreorder] save failed:", err);
    return null;
  }
}

export async function markPreorderMatched(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, "preorder_requests", id), {
      status: "matched",
      updatedAt: serverTimestamp(),
    });
  } catch {
    // ignore
  }
}
