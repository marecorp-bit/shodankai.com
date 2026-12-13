import fs from "node:fs";
import path from "node:path";
import { getCtx } from "@/lib/context";

export const runtime = "nodejs";

// ローカル保存した生成画像（OpenAI 背景など）を組織単位で配信する
export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await params;
  const ctx = await getCtx();
  if (parts[0] !== ctx.orgId || parts.some((p) => p.includes(".."))) return new Response("forbidden", { status: 403 });
  const file = path.join(process.cwd(), ".data", "storage", ...parts);
  if (!fs.existsSync(file)) return new Response("not found", { status: 404 });
  return new Response(fs.readFileSync(file), { headers: { "Content-Type": "image/png" } });
}
