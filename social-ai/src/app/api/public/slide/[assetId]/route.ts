import { one } from "@/lib/db";
import { verify } from "@/lib/secret";
import { slideJpeg } from "@/lib/render/jpeg";
import type { SlideSpec } from "@/lib/render/slide";

export const runtime = "nodejs";

// Instagram のサーバーが画像を取得するための公開エンドポイント。
// 署名（HMAC）と有効期限つきのURLのみ応答する。承認済み（予約・公開中）の投稿の画像に限る。
export async function GET(req: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  const id = assetId.replace(/\.jpe?g$/, "");
  const u = new URL(req.url);
  if (!verify(`slide/${id}`, Number(u.searchParams.get("e")), u.searchParams.get("s") || "")) return new Response("forbidden", { status: 403 });
  const a = await one<{ render_spec: SlideSpec }>(
    `select a.render_spec from public.content_assets a join public.content_posts p on p.id=a.post_id
     where a.id=$1 and a.kind='slide' and a.is_current and p.status in ('scheduled','published')`, [id]);
  if (!a) return new Response("not found", { status: 404 });
  const jpg = await slideJpeg(a.render_spec);
  return new Response(new Uint8Array(jpg), { headers: { "Content-Type": "image/jpeg", "Content-Length": String(jpg.length), "Cache-Control": "public, max-age=3600" } });
}
