import "server-only";
// K 投稿エージェント：承認済み・予約済みの投稿だけを Instagram に公開する。
// 公開直前に「承認時のハッシュ」と現在の内容を照合し、一致しない場合は公開しない。
import { one, q } from "./db";
import type { Ctx } from "./context";
import { contentHash, getPost, setStatus } from "./posts";
import { sign } from "./secret";
import * as ig from "./instagram";
import { lineNotify } from "./line";

type Schedule = {
  id: string; post_id: string; scheduled_at: string; status: string; attempts: number; max_attempts: number;
  approved_hash: string; container_id: string | null;
};

const log = (ctx: Ctx, s: Schedule, level: "info" | "warn" | "error", message: string, detail?: unknown) =>
  q("insert into public.publishing_logs(org_id, schedule_id, post_id, level, message, detail) values ($1,$2,$3,$4,$5,$6)",
    [ctx.orgId, s.id, s.post_id, level, message, detail === undefined ? null : JSON.stringify(detail)]);

export function publicBaseUrl() {
  const u = process.env.PUBLIC_BASE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  return u.replace(/\/$/, "");
}
export function signedSlideUrl(assetId: string, ttlSec = 6 * 3600) {
  const e = Math.floor(Date.now() / 1000) + ttlSec;
  return `${publicBaseUrl()}/api/public/slide/${assetId}.jpg?e=${e}&s=${sign(`slide/${assetId}`, e)}`;
}

export function composeCaption(caption: string, hashtags: string[]) {
  const tags = hashtags.filter(Boolean).join(" ");
  return tags ? `${caption.trim()}\n\n${tags}` : caption.trim();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFinished(token: string, id: string, timeoutMs: number) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const s = await ig.containerStatus(token, id);
    if (s.status_code === "FINISHED" || s.status_code === "PUBLISHED") return s.status_code;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new ig.IgError(`メディアの処理に失敗しました（${s.status_code}${s.status ? `: ${s.status}` : ""}）`, 400);
    if (Date.now() > end) return "IN_PROGRESS" as const;
    await sleep(ig.igMock() ? 10 : 5000);
  }
}

class Permanent extends Error {}

/** 予約時刻を過ぎた投稿を公開する（cron から呼ぶ）。1回の実行で最大 limit 件 */
export async function publishDue(ctx: Ctx, limit = 3) {
  const due = await q<Schedule>(
    `select * from public.publishing_schedules where org_id=$1 and status='scheduled' and scheduled_at <= now()
     and (next_attempt_at is null or next_attempt_at <= now()) order by scheduled_at limit $2`, [ctx.orgId, limit]);
  const results: { scheduleId: string; result: string }[] = [];
  for (const s of due) results.push({ scheduleId: s.id, result: await publishOne(ctx, s) });
  return results;
}

async function publishOne(ctx: Ctx, s0: Schedule): Promise<string> {
  // 二重実行防止：scheduled → publishing を取れた実行だけが処理する
  const s = await one<Schedule>("update public.publishing_schedules set status='publishing' where id=$1 and status='scheduled' returning *", [s0.id]);
  if (!s) return "skipped(他の実行が処理中)";
  try {
    const post = await getPost(ctx, s.post_id);
    if (!post) throw new Permanent("投稿が見つかりません");
    if (post.status !== "scheduled") throw new Permanent(`投稿の状態が「予約済み」ではありません（${post.status}）`);
    const hash = contentHash(post);
    if (hash !== s.approved_hash || hash !== post.content_hash) throw new Permanent("承認後に内容が変更されています。再承認が必要です");
    const appr = await one<{ action: string; content_hash: string | null }>(
      "select action, content_hash from public.content_approvals where org_id=$1 and post_id=$2 order by created_at desc limit 1", [ctx.orgId, post.id]);
    if (appr?.action !== "approved" || appr.content_hash !== hash) throw new Permanent("最新の承認記録と内容が一致しません");
    if (!["carousel", "single"].includes(post.format)) throw new Permanent(`${post.format} の自動公開は未対応です（カルーセル・単一画像のみ）`);

    const acc = await ig.getAccount(ctx);
    const token = await ig.getToken(ctx);
    if (!token || !acc?.ig_user_id) throw new Permanent("Instagram が未接続です（/instagram で接続してください）");
    if (!ig.igMock() && !publicBaseUrl()) throw new Permanent("PUBLIC_BASE_URL が未設定のため、Instagram が画像を取得できません");

    let container = s.container_id;
    if (!container) {
      const quota = await ig.publishingQuota(token, acc.ig_user_id);
      if (quota.used >= quota.total) throw new ig.IgError(`24時間の投稿上限に達しています（${quota.used}/${quota.total}）`, 429, 4, true);
      const assets = await q<{ id: string }>(
        "select id from public.content_assets where org_id=$1 and post_id=$2 and kind='slide' and is_current order by position", [ctx.orgId, post.id]);
      if (assets.length !== post.slides.length) throw new Permanent(`画像（${assets.length}枚）とスライド（${post.slides.length}枚）の数が一致しません。画像を再生成してください`);
      const caption = composeCaption(post.caption, post.hashtags);
      if (post.format === "carousel") {
        if (assets.length < 2 || assets.length > 20) throw new Permanent("カルーセルは2〜20枚です");
        const children: string[] = [];
        for (const a of assets) children.push((await ig.createChild(token, acc.ig_user_id, signedSlideUrl(a.id))).id);
        for (const c of children) if ((await waitFinished(token, c, 60000)) === "IN_PROGRESS") throw new ig.IgError("画像の処理に時間がかかっています", 0, undefined, true);
        container = (await ig.createCarousel(token, acc.ig_user_id, children, caption)).id;
      } else {
        container = (await ig.createSingle(token, acc.ig_user_id, signedSlideUrl(assets[0].id), caption)).id;
      }
      await q("update public.publishing_schedules set container_id=$2 where id=$1", [s.id, container]);
      await log(ctx, s, "info", "メディアコンテナを作成しました", { container });
    }
    if ((await waitFinished(token, container, 90000)) === "IN_PROGRESS") {
      await q("update public.publishing_schedules set status='scheduled', next_attempt_at=now() + interval '3 minutes' where id=$1", [s.id]);
      await log(ctx, s, "info", "Instagram 側で処理中のため、3分後に公開を再試行します");
      return "in_progress";
    }
    const media = await ig.publish(token, acc.ig_user_id, container);
    const link = (await ig.permalink(token, media.id).catch(() => ({ permalink: undefined }))).permalink ?? null;
    await q(`update public.publishing_schedules set status='published', ig_media_id=$2, permalink=$3, published_at=now(), last_error=null where id=$1`, [s.id, media.id, link]);
    await setStatus(ctx, post.id, "published");
    await q("update public.content_ideas set status='done' where org_id=$1 and id=$2", [ctx.orgId, post.idea_id]);
    const mock = ig.igMock();
    await log(ctx, s, mock ? "warn" : "info", mock ? "【モック】公開処理を模擬しました（Instagram には投稿されていません）" : "Instagram に公開しました", { media_id: media.id, permalink: link });
    await q("insert into public.notifications(org_id, kind, title, body, link) values ($1,'report',$2,$3,$4)",
      [ctx.orgId, mock ? "【モック】公開を模擬しました" : "Instagram に公開しました", post.title, `/content/${post.id}`]);
    if (!mock) await lineNotify(`【MARE Instagram】公開しました\n${post.title}\n${link ?? ""}`);
    return mock ? "mock_published" : "published";
  } catch (e) {
    const err = e as Error;
    const transient = err instanceof ig.IgError && err.transient;
    const attempts = s.attempts + 1;
    if (transient && attempts < s.max_attempts) {
      await q(`update public.publishing_schedules set status='scheduled', attempts=$2, last_error=$3,
               next_attempt_at=now() + make_interval(mins => $4) where id=$1`, [s.id, attempts, err.message, 10 * attempts]);
      await log(ctx, s, "warn", `公開に失敗しました（${attempts}/${s.max_attempts}回目）。${10 * attempts}分後に再試行します: ${err.message}`);
      return "retry";
    }
    const expired = err instanceof ig.IgError && err.code === 190;
    await q("update public.publishing_schedules set status='failed', attempts=$2, last_error=$3 where id=$1", [s.id, attempts, err.message]);
    await setStatus(ctx, s.post_id, "failed").catch(() => {});
    if (expired) await q("update public.instagram_accounts set connection_status='expired', last_error=$2 where org_id=$1", [ctx.orgId, err.message]);
    await log(ctx, s, "error", `公開に失敗しました: ${err.message}`);
    await q("insert into public.notifications(org_id, kind, title, body, link) values ($1,'error','Instagram 公開に失敗しました',$2,'/publishing')", [ctx.orgId, err.message]);
    await lineNotify(`【MARE Instagram】公開に失敗しました\n${err.message}\n管理画面の「投稿管理」を確認してください`);
    return "failed";
  }
}

/** 失敗した予約を再挑戦（人の操作）。内容が承認時と同じ場合のみ */
export async function retrySchedule(ctx: Ctx, scheduleId: string) {
  const s = await one<Schedule>("select * from public.publishing_schedules where org_id=$1 and id=$2 and status='failed'", [ctx.orgId, scheduleId]);
  if (!s) throw new Error("再試行できる予約がありません");
  const post = (await getPost(ctx, s.post_id))!;
  if (contentHash(post) !== s.approved_hash) throw new Error("承認後に内容が変更されています。再承認してください");
  await setStatus(ctx, post.id, "scheduled");
  await q("update public.publishing_schedules set status='scheduled', attempts=0, next_attempt_at=null, container_id=null, scheduled_at=greatest(scheduled_at, now()) where id=$1", [s.id]);
  await log(ctx, s, "info", "手動で再試行を登録しました");
}
