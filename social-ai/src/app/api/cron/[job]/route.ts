import { NextResponse } from "next/server";
import { getCtx } from "@/lib/context";
import { cronAuthorized } from "@/lib/secret";
import { JOBS, runJob, type Job } from "@/lib/autopilot";

export const runtime = "nodejs";
export const maxDuration = 300;

// GitHub Actions / Vercel Cron から呼ぶ。Authorization: Bearer $CRON_SECRET が必須。
async function handle(req: Request, { params }: { params: Promise<{ job: string }> }) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { job } = await params;
  if (!JOBS.includes(job as Job)) return NextResponse.json({ error: "unknown job" }, { status: 404 });
  try {
    return NextResponse.json({ job, ...(await runJob(await getCtx(), job as Job)) });
  } catch (e) {
    return NextResponse.json({ job, error: (e as Error).message }, { status: 500 });
  }
}
export const GET = handle;
export const POST = handle;
