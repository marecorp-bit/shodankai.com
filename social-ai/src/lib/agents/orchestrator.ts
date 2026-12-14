// A 統括エージェント: ワークフローの実行順序・品質ゲート・承認依頼を管理する
import "server-only";
import { q, one } from "../db";
import type { Ctx } from "../context";
import { claudeAvailable } from "../llm";
import { createPost, saveVersion, setStatus, contentHash, getPost, type Post } from "../posts";
import { newWorkflowId, runAgent } from "./runner";
import { runCompetitorResearch, runTrendResearch } from "./research";
import { runStrategy, runPlanner } from "./planning";
import { runCopywriter, runRevision, runVideo, runCreative, runRuleCheck, runFactCheck, runBrandCheck, latestChecks, type Idea } from "./content";

async function aiBackgroundEnabled(ctx: Ctx) {
  const s = await one<{ value: boolean }>("select value from public.system_settings where org_id=$1 and key='use_ai_backgrounds'", [ctx.orgId]);
  return s?.value === true;
}
export async function setting<T>(ctx: Ctx, key: string, fallback: T): Promise<T> {
  const s = await one<{ value: T }>("select value from public.system_settings where org_id=$1 and key=$2", [ctx.orgId, key]);
  return s ? s.value : fallback;
}
async function notify(ctx: Ctx, kind: string, title: string, body: string, link: string) {
  await q("insert into public.notifications(org_id, kind, title, body, link) values ($1,$2,$3,$4,$5)", [ctx.orgId, kind, title, body, link]);
}

/** 月曜: 競合 → トレンド → 戦略 → 週間企画 */
export async function weeklyPlanning(ctx: Ctx, instruction?: string) {
  const wf = newWorkflowId();
  return runAgent(ctx, "orchestrator", { workflowRunId: wf, instruction: instruction ?? "週次企画ワークフロー", input: { workflow: "weekly_planning" } }, async () => {
    const steps: Record<string, string> = {};
    const hasCompetitors = (await one<{ n: number }>("select count(*)::int n from public.competitor_accounts where org_id=$1", [ctx.orgId]))!.n > 0;
    if (hasCompetitors) steps.competitor = (await runCompetitorResearch(ctx, undefined, wf)).status;
    else steps.competitor = "skipped(競合未登録)";
    steps.trend = (await runTrendResearch(ctx, undefined, wf)).status;
    const st = await runStrategy(ctx, instruction, wf);
    steps.strategy = st.status;
    const plan = await runPlanner(ctx, { workflowRunId: wf, strategyId: (st.output as any)?.strategyId, instruction });
    steps.planner = plan.status;
    await notify(ctx, "report", "週間企画を作成しました", `企画 ${(plan.output as any)?.created ?? 0} 件（${claudeAvailable() ? "AI生成" : "テーマ帳から割当・Claude未接続"}）`, "/planning");
    return { output: steps, mode: claudeAvailable() ? "live" : "rule" };
  });
}

/** 品質ゲート: 機械チェック（必須）＋ファクト・ブランド（Claude 接続時） */
export async function qualityGate(ctx: Ctx, postId: string, wf?: string) {
  let post = (await getPost(ctx, postId))!;
  await setStatus(ctx, postId, "checking");
  const rule = await runRuleCheck(ctx, post, wf);
  let fact = null, brand = null;
  if (claudeAvailable()) {
    fact = await runFactCheck(ctx, post, wf);
    brand = await runBrandCheck(ctx, post, wf);
  }
  const ruleOk = (rule.output as any)?.passed === true;
  const factOk = fact ? fact.status === "succeeded" && (fact.output as any)?.passed : null;
  const brandOk = brand ? brand.status === "succeeded" && (brand.output as any)?.passed : null;
  const passed = ruleOk && factOk !== false && brandOk !== false;
  await setStatus(ctx, postId, passed ? "draft" : "needs_revision");
  return { passed, ruleOk, factOk, brandOk };
}

export async function requestApproval(ctx: Ctx, postId: string) {
  const post = (await getPost(ctx, postId))!;
  const checks = await latestChecks(ctx, postId, post.version);
  const rule = checks.find((c) => c.kind === "rule");
  if (!rule?.passed) throw new Error("機械チェックに合格していないため承認依頼できません");
  for (const k of ["fact", "brand"]) { const c = checks.find((x) => x.kind === k); if (c && !c.passed) throw new Error(`${k === "fact" ? "ファクト" : "ブランド"}チェックが不合格です`); }
  await q("insert into public.content_approvals(org_id, post_id, post_version, action, actor_id, actor_name) values ($1,$2,$3,'requested',$4,$5)",
    [ctx.orgId, postId, post.version, ctx.userId, ctx.userName]);
  await setStatus(ctx, postId, "pending_approval");
  await notify(ctx, "approval_request", `承認依頼: ${post.title}`, `v${post.version}`, `/approvals`);
}

async function afterContentChange(ctx: Ctx, postId: string, wf: string, opts: { autoRequest: boolean }) {
  const post = (await getPost(ctx, postId))!;
  if (post.format === "reel" && claudeAvailable() && !post.reel_script) {
    const v = await runVideo(ctx, post, { workflowRunId: wf });
    if (v.status === "succeeded") await q("update public.content_posts set reel_script=$3::jsonb where org_id=$1 and id=$2", [ctx.orgId, postId, JSON.stringify(v.output)]);
  }
  await runCreative(ctx, (await getPost(ctx, postId))!, { workflowRunId: wf, aiBackground: await aiBackgroundEnabled(ctx) });
  const gate = await qualityGate(ctx, postId, wf);
  if (gate.passed && opts.autoRequest) await requestApproval(ctx, postId);
  return gate;
}

/** 火〜金: 企画 → 文章 → 画像 → チェック →（不合格なら1回だけ自動修正）→ 承認依頼 */
export async function producePost(ctx: Ctx, ideaId: string, instruction?: string) {
  const wf = newWorkflowId();
  const idea = await one<Idea>("select * from public.content_ideas where org_id=$1 and id=$2", [ctx.orgId, ideaId]);
  if (!idea) throw new Error("企画が見つかりません");
  let postId: string | null = null;
  const run = await runAgent(ctx, "orchestrator", { workflowRunId: wf, instruction: instruction ?? `投稿制作: ${idea.title}`, input: { workflow: "produce_post", ideaId } }, async () => {
    await q("update public.content_ideas set status='in_production' where org_id=$1 and id=$2", [ctx.orgId, ideaId]);
    const copy = await runCopywriter(ctx, idea, { workflowRunId: wf, instruction });
    if (copy.status !== "succeeded" || !copy.output) throw new Error(`文章生成に失敗: ${copy.error}`);
    const c = copy.output;
    postId = await createPost(ctx, { ideaId, title: c.title, category: idea.category, format: idea.format, hook: c.hook, slides: c.slides,
      caption: c.caption, hashtags: c.hashtags, cta: c.cta, story_text: c.story_text, mode: copy.mode }, copy.runId);
    let gate = await afterContentChange(ctx, postId, wf, { autoRequest: false });
    if (!gate.passed && claudeAvailable()) {
      const post = (await getPost(ctx, postId))!;
      const checks = await latestChecks(ctx, postId, post.version);
      const feedback = checks.flatMap((ch) => ch.findings.filter((f) => f.severity !== "info").map((f) => `[${ch.kind}/${f.severity}] ${f.field}: ${f.issue}${f.excerpt ? `「${f.excerpt}」` : ""}${f.suggestion ? ` → ${f.suggestion}` : ""}`)).join("\n");
      const rev = await runRevision(ctx, post, feedback, { workflowRunId: wf });
      if (rev.status === "succeeded" && rev.output) {
        await saveVersion(ctx, postId, { title: rev.output.title, hook: rev.output.hook, slides: rev.output.slides, caption: rev.output.caption,
          hashtags: rev.output.hashtags, cta: rev.output.cta, story_text: rev.output.story_text }, "revised_by_checks", rev.runId);
        gate = await afterContentChange(ctx, postId, wf, { autoRequest: false });
      }
    }
    if (gate.passed) await requestApproval(ctx, postId);
    await q("update public.content_ideas set status='done' where org_id=$1 and id=$2", [ctx.orgId, ideaId]);
    return { output: { postId, ...gate }, mode: copy.mode === "live" ? "live" : "offline" };
  });
  return { ...run, postId };
}

/** 人間の手修正を保存 → 画像再生成 → 機械チェック */
export async function saveManualEdit(ctx: Ctx, postId: string, patch: Partial<Post>) {
  const v = await saveVersion(ctx, postId, { ...patch, generated_mode: "manual" }, "edited");
  const wf = newWorkflowId();
  await runCreative(ctx, (await getPost(ctx, postId))!, { workflowRunId: wf, aiBackground: false });
  await runRuleCheck(ctx, (await getPost(ctx, postId))!, wf);
  return v;
}

/** 再生成（指示付き書き直し、または企画からの作り直し） */
export async function regeneratePost(ctx: Ctx, postId: string, instruction: string) {
  const post = (await getPost(ctx, postId))!;
  if (!claudeAvailable()) throw new Error("Claude API 未接続のため再生成できません（手動で編集してください）");
  const wf = newWorkflowId();
  const rev = await runRevision(ctx, post, instruction || "全体をより具体的で読みやすく書き直してください", { workflowRunId: wf });
  if (rev.status !== "succeeded" || !rev.output) throw new Error(rev.error ?? "再生成に失敗しました");
  await saveVersion(ctx, postId, { ...rev.output, generated_mode: "live" }, "regenerated", rev.runId);
  return afterContentChange(ctx, postId, wf, { autoRequest: false });
}

export async function runChecks(ctx: Ctx, postId: string) {
  const wf = newWorkflowId();
  return qualityGate(ctx, postId, wf);
}

export async function rerender(ctx: Ctx, postId: string, aiBackground: boolean) {
  const post = (await getPost(ctx, postId))!;
  if (["scheduled", "published"].includes(post.status)) throw new Error("予約済み・公開済みの投稿の画像は変更できません。予約を取り消してから操作してください");
  return runCreative(ctx, post, { workflowRunId: newWorkflowId(), aiBackground });
}

// ───────────── 承認 ─────────────
export async function decide(ctx: Ctx, postId: string, action: "approved" | "rejected" | "revision_requested", comment: string, manualConfirm: boolean) {
  const post = (await getPost(ctx, postId))!;
  if (post.status !== "pending_approval") throw new Error("承認待ちの投稿ではありません");
  if (action !== "approved" && !comment.trim()) throw new Error("差し戻し・却下には理由（修正指示）が必要です");
  let hash: string | null = null;
  if (action === "approved") {
    const checks = await latestChecks(ctx, postId, post.version);
    if (!checks.find((c) => c.kind === "rule")?.passed) throw new Error("機械チェックに合格していません");
    for (const k of ["fact", "brand"] as const) {
      const c = checks.find((x) => x.kind === k);
      if (c && !c.passed) throw new Error(`${k === "fact" ? "ファクト" : "ブランド"}チェックが不合格です`);
      if (!c && !manualConfirm) throw new Error(`${k === "fact" ? "ファクト" : "ブランド"}チェック（AI）が未実施です。人が確認したことにチェックを入れてください`);
    }
    hash = contentHash(post);
  }
  await q(`insert into public.content_approvals(org_id, post_id, post_version, action, comment, content_hash, actor_id, actor_name)
           values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [ctx.orgId, postId, post.version, action, (comment || (manualConfirm ? "AIチェック未実施分は人が確認済み" : "")) || null, hash, ctx.userId, ctx.userName]);
  if (action === "approved") {
    await q("update public.content_posts set status='approved', content_hash=$3 where org_id=$1 and id=$2", [ctx.orgId, postId, hash]);
    // 自動予約：承認（人の操作）後に、企画の予定日の公開時刻で予約する
    if (await setting(ctx, "auto_schedule_on_approval", true)) {
      const at = await autoSlot(ctx, post.idea_id);
      await schedulePost(ctx, postId, at.toISOString());
      return { scheduledAt: at };
    }
  } else await setStatus(ctx, postId, action === "rejected" ? "rejected" : "needs_revision");
  return {};
}

/** 公開時刻（日本時間 publish_time）を企画の予定日に設定。過ぎていれば翌日以降の空いている日 */
async function autoSlot(ctx: Ctx, ideaId: string | null) {
  const [hh, mm] = String(await setting(ctx, "publish_time", "19:00")).split(":").map(Number);
  const idea = ideaId ? await one<{ d: string }>("select to_char(planned_date, 'YYYY-MM-DD') d from public.content_ideas where id=$1", [ideaId]) : null;
  const jst = (ymd: string) => new Date(`${ymd}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+09:00`);
  const minAt = Date.now() + 30 * 60e3; // 承認から最低30分は空ける（取り消しの猶予）
  let at = idea?.d ? jst(idea.d) : new Date(0);
  const taken = new Set((await q<{ d: string }>(
    "select to_char(scheduled_at at time zone 'Asia/Tokyo', 'YYYY-MM-DD') d from public.publishing_schedules where org_id=$1 and status in ('scheduled','publishing','published') and scheduled_at > now() - interval '1 day'", [ctx.orgId])).map((r) => r.d));
  if (at.getTime() < minAt || (idea?.d && taken.has(idea.d))) {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    for (let i = 0; i < 30; i++) {
      const d = new Date(Date.parse(today) + i * 86400e3).toISOString().slice(0, 10);
      const c = jst(d);
      if (c.getTime() >= minAt && !taken.has(d)) { at = c; break; }
    }
  }
  return at;
}

/** 差し戻し内容を AI で反映 → チェック → 合格なら再度承認依頼 */
export async function applyRevision(ctx: Ctx, postId: string) {
  const last = await one<{ comment: string }>(
    "select comment from public.content_approvals where org_id=$1 and post_id=$2 and action='revision_requested' order by created_at desc limit 1", [ctx.orgId, postId]);
  if (!last) throw new Error("修正指示がありません");
  await regeneratePost(ctx, postId, last.comment);
  const post = (await getPost(ctx, postId))!;
  const checks = await latestChecks(ctx, postId, post.version);
  if (checks.every((c) => c.passed)) await requestApproval(ctx, postId);
}

// ───────────── 投稿予約（公開は K 投稿エージェント = lib/publisher.ts が cron で実行） ─────────────
export async function schedulePost(ctx: Ctx, postId: string, at: string) {
  const post = (await getPost(ctx, postId))!;
  if (post.status !== "approved") throw new Error("承認済みの投稿のみ予約できます");
  if (contentHash(post) !== post.content_hash) throw new Error("承認後に内容が変わっています。再承認が必要です");
  const s = await one<{ id: string }>(
    `insert into public.publishing_schedules(org_id, post_id, instagram_account_id, scheduled_at, approved_hash)
     values ($1,$2,(select id from public.instagram_accounts where org_id=$1 limit 1),$3,$4) returning id`,
    [ctx.orgId, postId, new Date(at).toISOString(), post.content_hash]);
  await setStatus(ctx, postId, "scheduled");
  await q("insert into public.publishing_logs(org_id, schedule_id, post_id, level, message) values ($1,$2,$3,'info',$4)",
    [ctx.orgId, s!.id, postId, `予約を登録しました（${new Date(at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}）`]);
}

export async function cancelSchedule(ctx: Ctx, scheduleId: string) {
  const s = await one<{ post_id: string }>("update public.publishing_schedules set status='canceled' where org_id=$1 and id=$2 and status in ('scheduled','failed') returning post_id", [ctx.orgId, scheduleId]);
  if (!s) throw new Error("取り消せる予約がありません");
  await q("update public.content_posts set status='approved' where org_id=$1 and id=$2", [ctx.orgId, s.post_id]);
  await q("insert into public.publishing_logs(org_id, schedule_id, post_id, level, message) values ($1,$2,$3,'info','予約を取り消しました')", [ctx.orgId, scheduleId, s.post_id]);
}
