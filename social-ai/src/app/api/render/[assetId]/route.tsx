import { ImageResponse } from "next/og";
import { one } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { SlideImage, fonts, W, H, type SlideSpec } from "@/lib/render/slide";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  const ctx = await getCtx();
  const a = await one<{ render_spec: SlideSpec; position: number; post_id: string }>(
    "select render_spec, position, post_id from public.content_assets where org_id=$1 and id=$2 and kind='slide'", [ctx.orgId, assetId]);
  if (!a) return new Response("not found", { status: 404 });
  const download = new URL(req.url).searchParams.has("download");
  return new ImageResponse(<SlideImage spec={a.render_spec} />, {
    width: W, height: H, fonts: fonts(),
    headers: {
      "Cache-Control": "private, max-age=31536000, immutable",
      ...(download ? { "Content-Disposition": `attachment; filename="slide-${String(a.position + 1).padStart(2, "0")}.png"` } : {}),
    },
  });
}
