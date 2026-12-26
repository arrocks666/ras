// app/api/chat/img/[id]/route.ts
// Serves a temporary chat photo (stored in Firestore chat_images) so the
// Google Lens actor can download it by URL.
import { loadTempChatImage } from "@/lib/chatLens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9]{6,40}$/.test(id)) {
    return new Response("Not found", { status: 404 });
  }
  const dataUrl = await loadTempChatImage(id);
  if (!dataUrl) return new Response("Not found", { status: 404 });

  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!m) return new Response("Bad image", { status: 500 });

  const buf = Buffer.from(m[2], "base64");
  return new Response(buf, {
    status: 200,
    headers: {
      "Content-Type": m[1],
      "Content-Length": String(buf.byteLength),
      "Cache-Control": "private, max-age=600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
