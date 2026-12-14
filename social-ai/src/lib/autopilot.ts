import "server-only";
// 自動運用ジョブ（cron から呼ぶ）。公開は「人が承認した投稿」だけ。
//   weekly  : 来週分の戦略・企画を作成（未作成なら）
//   daily   : 予定日が近い企画の投稿を制作 → チェック → 承認依頼、承認待ちを LINE で通知
//   publish : 予約時刻を過ぎた承認済み投稿を公開
//   token   : Instagram 長期トークンの更新・接続確認
import { one, q } from "./db";
import type { Ctx } from "./context";
import { nextMonday } from "./agents/planning";
import { producePost, setting, weeklyPlanning } from "./agents/orchestrator";
import { publishDue } from "./publisher";
import * as ig from "./instagram";
import { lineNotify } from "./line";
import { publicBaseUrl } from "./publisher";

export const JOBS = ["weekly", "daily", "publish", "token"] as const;
export type Job = (typeof JOBS)[number];

const jstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

export async function runJob(ctx: Ctx, job: Job): Promise<Record<string, unknown>> {
  // 公開ジョブは、承認・予約済みの投稿を予約どおりに出すだけなのでマスタースイッチと独立
  if (job !== "publish" && job !== "token" && !(await setting(ctx, "autopilot_enabled", false)))
    return { skipped: "自動運用が無効です（Instagram・自動運用 > 運用設定）" };
  const out = await (async () => {
    switch (job) {
      case "weekly": {
        const start = nextMonday().toISOString().slice(0, 10);
        const exists = await one("select 1 from public.content_strategies where org_id=$1 and period_type='week' and period_start=$2", [ctx.orgId, start]);
        if (exists) return { skipped: `来週（${start}〜）の戦略は作成済みです` };
        const r = await weeklyPlanning(ctx, "自動運用：週次企画");
        return { status: r.status, week: start };
      }
      case "daily": {
        const limit = Number(await setting(ctx, "daily_produce_limit", 2));
        const ahead = Number(await setting(ctx, "produce_days_ahead", 3));
        const ideas = await q<{ id: string; title: string }>(
          `select id, title from public.content_ideas where org_id=$1 and status='idea' and planned_date between $2::date and $2::date + $3::int
           order by planned_date limit $4`, [ctx.orgId, jstToday(), ahead, limit]);
        const produced: { title: string; postId: string | null; status: string }[] = [];
        for (const i of ideas) {
          try { const r = await producePost(ctx, i.id, "自動運用：投稿制作"); produced.push({ title: i.title, postId: r.postId, status: r.status }); }
          catch (e) { produced.push({ title: i.title, postId: null, status: `error: ${(e as Error).message}` }); }
        }
        const pending = await q<{ id: string; title: string }>("select id, title from public.content_posts where org_id=$1 and status='pending_approval' order by created_at", [ctx.orgId]);
        const fix = await q<{ title: string }>("select title from public.content_posts where org_id=$1 and status in ('needs_revision','draft') and created_at > now() - interval '14 days'", [ctx.orgId]);
        if (pending.length || fix.length) {
          const base = publicBaseUrl();
          await lineNotify([
            "【MARE Instagram】確認をお願いします",
            pending.length ? `承認待ち ${pending.length}件\n${pending.map((p) => `・${p.title}${base ? `\n  ${base}/content/${p.id}` : ""}`).join("\n")}` : "",
            fix.length ? `要修正 ${fix.length}件（自動チェック不合格）` : "",
            "承認された投稿だけが予定日に自動公開されます。",
          ].filter(Boolean).join("\n\n"));
        }
        return { produced, pending: pending.length, needsFix: fix.length };
      }
      case "publish":
        return { results: await publishDue(ctx) };
      case "token": {
        const acc = await ig.getAccount(ctx);
        if (!acc?.token_encrypted && !process.env.IG_ACCESS_TOKEN && !ig.igMock()) return { skipped: "Instagram 未接続" };
        const refreshed = await ig.refresh(ctx).catch((e) => ({ error: (e as Error).message }));
        const me = await ig.check(ctx).then((m) => ({ ok: true, username: m.username })).catch((e) => ({ ok: false, error: (e as Error).message }));
        const a = await ig.getAccount(ctx);
        const days = a?.token_expires_at ? Math.floor((new Date(a.token_expires_at).getTime() - Date.now()) / 86400e3) : null;
        if (!me.ok || (days !== null && days <= 7))
          await lineNotify(`【MARE Instagram】接続を確認してください\n${!me.ok ? (me as { error: string }).error : `トークンの期限まで残り${days}日です`}`);
        return { refreshed, me, daysLeft: days };
      }
    }
  })();
  const quiet = job === "publish" && !(out as { results?: unknown[] }).results?.length;
  if (!quiet) await q("insert into public.publishing_logs(org_id, level, message, detail) values ($1,'info',$2,$3)",
    [ctx.orgId, `自動運用ジョブ ${job} を実行しました`, JSON.stringify(out)]).catch(() => {});
  return out;
}
