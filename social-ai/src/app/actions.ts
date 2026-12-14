"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import * as O from "@/lib/agents/orchestrator";
import { runCompetitorResearch, runTrendResearch } from "@/lib/agents/research";
import { runStrategy, runPlanner } from "@/lib/agents/planning";
import type { Slide } from "@/lib/posts";
import * as IG from "@/lib/instagram";
import { retrySchedule } from "@/lib/publisher";
import { runJob, JOBS, type Job } from "@/lib/autopilot";
import { lineNotify } from "@/lib/line";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const lines = (v: string) => v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

function isRedirect(e: unknown) { return typeof e === "object" && e !== null && "digest" in e && String((e as any).digest).startsWith("NEXT_REDIRECT"); }
async function act(back: string, fn: () => Promise<string | void>) {
  let msg: string | void;
  try { msg = await fn(); } catch (e) {
    if (isRedirect(e)) throw e;
    redirect(`${back}${back.includes("?") ? "&" : "?"}err=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`);
  }
  revalidatePath("/", "layout");
  redirect(`${back}${back.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg || "完了しました")}`);
}
const statusMsg = (r: { status: string; error?: string }, ok: string) =>
  r.status === "succeeded" ? ok : r.status === "skipped" ? `未実行: ${r.error}` : (() => { throw new Error(r.error ?? "失敗しました"); })();

// ───── ワークフロー・エージェント ─────
export async function weeklyPlanningAction(f: FormData) {
  await act(s(f, "back") || "/planning", async () => statusMsg(await O.weeklyPlanning(await getCtx(), s(f, "instruction") || undefined), "週次ワークフローを実行しました"));
}
export async function runAgentAction(f: FormData) {
  const key = s(f, "agent"); const instruction = s(f, "instruction") || undefined;
  await act(s(f, "back") || `/agents/${key}`, async () => {
    const ctx = await getCtx();
    const r = key === "competitor" ? await runCompetitorResearch(ctx, instruction)
      : key === "trend" ? await runTrendResearch(ctx, instruction)
      : key === "strategy" ? await runStrategy(ctx, instruction)
      : key === "planner" ? await runPlanner(ctx, { instruction })
      : null;
    if (!r) throw new Error("このエージェントは個別実行できません");
    return statusMsg(r, "実行しました");
  });
}
export async function toggleAgentAction(f: FormData) {
  await act(`/agents/${s(f, "agent")}`, async () => {
    const ctx = await getCtx();
    await q("update public.agents set enabled = not enabled where org_id=$1 and key=$2", [ctx.orgId, s(f, "agent")]);
    return "設定を変更しました";
  });
}

// ───── 競合 ─────
export async function addCompetitorAction(f: FormData) {
  await act("/competitors", async () => {
    const ctx = await getCtx();
    if (!s(f, "name")) throw new Error("名前は必須です");
    await q(`insert into public.competitor_accounts(org_id, name, instagram_handle, website, segment, notes) values ($1,$2,$3,$4,$5,$6)`,
      [ctx.orgId, s(f, "name"), s(f, "instagram_handle").replace(/^@/, "") || null, s(f, "website") || null, s(f, "segment") || null, s(f, "notes") || null]);
    return "競合を登録しました";
  });
}
export async function deleteCompetitorAction(f: FormData) {
  await act("/competitors", async () => {
    const ctx = await getCtx();
    await q("delete from public.competitor_accounts where org_id=$1 and id=$2", [ctx.orgId, s(f, "id")]);
    return "削除しました";
  });
}
export async function addCompetitorPostAction(f: FormData) {
  await act("/competitors", async () => {
    const ctx = await getCtx();
    await q(`insert into public.competitor_posts(org_id, competitor_id, post_url, posted_on, format, theme, hook, public_reactions, why_it_works)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [ctx.orgId, s(f, "competitor_id"), s(f, "post_url") || null, s(f, "posted_on") || null, s(f, "format") || null, s(f, "theme") || null,
        s(f, "hook") || null, s(f, "public_reactions") || null, s(f, "why_it_works") || null]);
    return "投稿事例を記録しました";
  });
}

// ───── 企画 ─────
export async function addIdeaAction(f: FormData) {
  await act(s(f, "back") || "/planning", async () => {
    const ctx = await getCtx();
    if (!s(f, "title")) throw new Error("タイトルは必須です");
    await q(`insert into public.content_ideas(org_id, title, category, format, angle, target, planned_date, source) values ($1,$2,$3,$4,$5,$6,$7,'manual')`,
      [ctx.orgId, s(f, "title"), s(f, "category"), s(f, "format") || "carousel", s(f, "angle") || null, s(f, "target") || null, s(f, "planned_date") || null]);
    return "企画を追加しました";
  });
}
export async function updateIdeaAction(f: FormData) {
  await act(s(f, "back") || "/planning", async () => {
    const ctx = await getCtx();
    await q(`update public.content_ideas set title=$3, angle=$4, planned_date=$5, format=$6, status=$7 where org_id=$1 and id=$2`,
      [ctx.orgId, s(f, "id"), s(f, "title"), s(f, "angle") || null, s(f, "planned_date") || null, s(f, "format"), s(f, "status")]);
    return "企画を更新しました";
  });
}
export async function produceAction(f: FormData) {
  const ctx = await getCtx();
  let postId: string | null = null;
  await act(s(f, "back") || "/planning", async () => {
    const r = await O.producePost(ctx, s(f, "idea_id"), s(f, "instruction") || undefined);
    if (r.status === "failed") throw new Error(r.error ?? "制作に失敗しました");
    postId = r.postId;
    if (postId) redirect(`/content/${postId}?msg=${encodeURIComponent("投稿案を作成しました")}`);
    return "制作しました";
  });
}

// ───── 制作 ─────
export async function savePostAction(f: FormData) {
  const id = s(f, "id");
  await act(`/content/${id}`, async () => {
    const ctx = await getCtx();
    const slides: Slide[] = JSON.parse(s(f, "slides_json"));
    await O.saveManualEdit(ctx, id, {
      title: s(f, "title"), hook: s(f, "hook"), slides, caption: String(f.get("caption") ?? ""),
      hashtags: s(f, "hashtags").split(/[\s,、]+/).filter(Boolean).map((h) => (h.startsWith("#") ? h : `#${h}`)),
      cta: s(f, "cta"), story_text: s(f, "story_text"),
    });
    return "保存しました（新しいバージョン・画像を再生成・機械チェック済み）";
  });
}
export async function regenerateAction(f: FormData) {
  const id = s(f, "id");
  await act(`/content/${id}`, async () => { await O.regeneratePost(await getCtx(), id, s(f, "instruction")); return "再生成しました"; });
}
export async function rerenderAction(f: FormData) {
  const id = s(f, "id");
  await act(`/content/${id}`, async () => { const r = await O.rerender(await getCtx(), id, s(f, "ai_bg") === "on"); return statusMsg(r, "画像を再生成しました"); });
}
export async function checkAction(f: FormData) {
  const id = s(f, "id");
  await act(`/content/${id}`, async () => {
    const g = await O.runChecks(await getCtx(), id);
    return g.passed ? "チェックに合格しました。承認依頼できます" : "チェックで修正が必要な点が見つかりました";
  });
}
export async function requestApprovalAction(f: FormData) {
  const id = s(f, "id");
  await act(`/content/${id}`, async () => { await O.requestApproval(await getCtx(), id); return "承認を依頼しました"; });
}

// ───── 承認 ─────
export async function decideAction(f: FormData) {
  const id = s(f, "id");
  await act(s(f, "back") || "/approvals", async () => {
    const action = s(f, "action") as "approved" | "rejected" | "revision_requested";
    const r = await O.decide(await getCtx(), id, action, s(f, "comment"), s(f, "manual_confirm") === "on");
    return action === "approved" ? (r.scheduledAt ? `承認しました。${r.scheduledAt.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" })} に自動公開を予約しました（投稿管理で取り消せます）` : "承認しました") : action === "rejected" ? "却下しました" : "差し戻しました";
  });
}
export async function applyRevisionAction(f: FormData) {
  const id = s(f, "id");
  await act(`/content/${id}`, async () => { await O.applyRevision(await getCtx(), id); return "修正指示を反映しました"; });
}

// ───── 投稿管理 ─────
export async function scheduleAction(f: FormData) {
  await act("/publishing", async () => {
    const at = s(f, "at"); if (!at) throw new Error("日時を指定してください");
    await O.schedulePost(await getCtx(), s(f, "id"), `${at}:00+09:00`);
    return "予約を登録しました";
  });
}
export async function cancelScheduleAction(f: FormData) {
  await act("/publishing", async () => { await O.cancelSchedule(await getCtx(), s(f, "id")); return "予約を取り消しました"; });
}

export async function retryScheduleAction(f: FormData) {
  await act("/publishing", async () => { await retrySchedule(await getCtx(), s(f, "id")); return "再試行を登録しました（次回の公開ジョブで実行）"; });
}

// ───── Instagram 接続・自動運用 ─────
export async function connectInstagramAction(f: FormData) {
  await act("/instagram", async () => { const m = await IG.connect(await getCtx(), s(f, "token")); return `@${m.username} と接続しました`; });
}
export async function checkInstagramAction() {
  await act("/instagram", async () => { const m = await IG.check(await getCtx()); return `接続OK: @${m.username}（${m.account_type ?? "種別不明"}）`; });
}
export async function disconnectInstagramAction() {
  await act("/instagram", async () => { await IG.disconnect(await getCtx()); return "接続を解除しました（保存したトークンを削除）"; });
}
export async function runJobAction(f: FormData) {
  const job = s(f, "job") as Job;
  await act("/instagram", async () => {
    if (!JOBS.includes(job)) throw new Error("不明なジョブです");
    const r = await runJob(await getCtx(), job);
    return `ジョブ ${job}: ${JSON.stringify(r).slice(0, 300)}`;
  });
}
export async function testLineAction() {
  await act("/instagram", async () => {
    const r = await lineNotify("【MARE Social AI】LINE 通知のテストです");
    if (!r.sent) throw new Error(`送信しませんでした: ${r.reason}`);
    return "LINE にテスト通知を送りました";
  });
}
export async function saveAutopilotAction(f: FormData) {
  await act("/instagram", async () => {
    const ctx = await getCtx();
    const time = s(f, "publish_time");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("公開時刻は HH:MM で入力してください");
    const vals: [string, unknown][] = [
      ["autopilot_enabled", s(f, "autopilot_enabled") === "on"], ["auto_schedule_on_approval", s(f, "auto_schedule_on_approval") === "on"],
      ["publish_time", time], ["daily_produce_limit", Math.min(5, Math.max(1, Number(s(f, "daily_produce_limit")) || 2))],
      ["produce_days_ahead", Math.min(7, Math.max(1, Number(s(f, "produce_days_ahead")) || 3))],
    ];
    for (const [k, v] of vals) await q(`insert into public.system_settings(org_id, key, value) values ($1,$2,$3::jsonb)
      on conflict (org_id, key) do update set value=excluded.value, updated_at=now()`, [ctx.orgId, k, JSON.stringify(v)]);
    return "運用設定を保存しました";
  });
}

// ───── ブランド設定 ─────
export async function saveBrandAction(f: FormData) {
  await act("/brand", async () => {
    const ctx = await getCtx();
    const colors = Object.fromEntries(["primary", "accent", "highlight", "background", "text", "muted"].map((k) => [k, s(f, `color_${k}`)]));
    for (const v of Object.values(colors)) if (!/^#[0-9a-fA-F]{6}$/.test(v)) throw new Error(`色は #RRGGBB 形式で入力してください: ${v}`);
    const mix = JSON.parse(s(f, "category_mix_json"));
    const total = mix.reduce((a: number, c: { ratio: number }) => a + Number(c.ratio), 0);
    if (total !== 100) throw new Error(`カテゴリ比率の合計が ${total}% です（100% にしてください）`);
    const services = JSON.parse(s(f, "services_json"));
    const themeBank = JSON.parse(s(f, "theme_bank_json"));
    await q(`update public.brand_profiles set brand_name=$2, concept=$3, philosophy=$4::jsonb, vision=$5, colors=$6::jsonb, tone=$7,
               target_audience=$8::jsonb, goals=$9::jsonb, company_info=$10::jsonb, services=$11::jsonb, category_mix=$12::jsonb,
               theme_bank=$13::jsonb, logo_url=$14, fonts=$15::jsonb, updated_by=$16, updated_at=now() where org_id=$1`,
      [ctx.orgId, s(f, "brand_name"), s(f, "concept"), JSON.stringify(lines(s(f, "philosophy"))), s(f, "vision"), JSON.stringify(colors), s(f, "tone"),
        JSON.stringify(lines(s(f, "target_audience"))), JSON.stringify(lines(s(f, "goals"))), s(f, "company_info_json") || "{}",
        JSON.stringify(services), JSON.stringify(mix), JSON.stringify(themeBank), s(f, "logo_url") || null,
        JSON.stringify({ heading: s(f, "font_heading"), body: s(f, "font_body") }), ctx.userId]);
    return "ブランド設定を保存しました";
  });
}
export async function addGuidelineAction(f: FormData) {
  await act("/brand#guidelines", async () => {
    const ctx = await getCtx();
    if (!s(f, "content")) throw new Error("内容を入力してください");
    await q("insert into public.brand_guidelines(org_id, kind, content, note) values ($1,$2,$3,$4)", [ctx.orgId, s(f, "kind"), s(f, "content"), s(f, "note") || null]);
    return "追加しました";
  });
}
export async function removeGuidelineAction(f: FormData) {
  await act("/brand#guidelines", async () => {
    const ctx = await getCtx();
    await q("update public.brand_guidelines set active=false where org_id=$1 and id=$2", [ctx.orgId, s(f, "id")]);
    return "無効にしました";
  });
}
export async function saveSettingsAction(f: FormData) {
  await act("/brand#settings", async () => {
    const ctx = await getCtx();
    const vals: [string, unknown][] = [
      ["monthly_budget_usd", Number(s(f, "monthly_budget_usd"))], ["posts_per_week", Math.min(5, Math.max(3, Number(s(f, "posts_per_week"))))],
      ["claude_model", s(f, "claude_model")], ["use_ai_backgrounds", s(f, "use_ai_backgrounds") === "on"],
    ];
    for (const [k, v] of vals) await q(`insert into public.system_settings(org_id, key, value) values ($1,$2,$3::jsonb)
      on conflict (org_id, key) do update set value=excluded.value, updated_at=now()`, [ctx.orgId, k, JSON.stringify(v)]);
    return "設定を保存しました";
  });
}
export async function markNotificationsReadAction() {
  await act("/", async () => { const ctx = await getCtx(); await q("update public.notifications set read_at=now() where org_id=$1 and read_at is null", [ctx.orgId]); return "既読にしました"; });
}
