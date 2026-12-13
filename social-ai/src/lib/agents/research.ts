// C 競合リサーチ / D 市場・トレンドリサーチ
// Web検索で調べ → 構造化。保存する URL は「検索結果として実際に返ってきた URL」に限定する。
import "server-only";
import { z } from "zod";
import { q, one } from "../db";
import type { Ctx } from "../context";
import { loadBrand, brandBrief } from "../brand";
import { research, generate, mergeUsage, type Source } from "../llm";
import { runAgent } from "./runner";

const normalize = (u: string) => u.replace(/[#?].*$/, "").replace(/\/$/, "");

async function saveReport(ctx: Ctx, kind: string, title: string, summary: string, body: unknown, runId: string,
  sources: { title: string; url: string; publisher?: string | null; published_at?: string | null }[], verified: Source[]) {
  const r = await one<{ id: string }>(
    `insert into public.research_reports(org_id, kind, title, summary, body, agent_run_id, period_start, period_end)
     values ($1,$2,$3,$4,$5::jsonb,$6, current_date - 7, current_date) returning id`,
    [ctx.orgId, kind, title, summary, JSON.stringify(body), runId]);
  const ok = new Set(verified.map((s) => normalize(s.url)));
  for (const s of sources) {
    const date = s.published_at && /^\d{4}-\d{2}-\d{2}$/.test(s.published_at) ? s.published_at : null;
    await q(
      `insert into public.research_sources(org_id, report_id, title, url, publisher, published_at, verified_in_search)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [ctx.orgId, r!.id, s.title, s.url, s.publisher ?? null, date, ok.has(normalize(s.url))]);
  }
  return r!.id;
}

// ───────────── D: トレンド ─────────────
const TrendSchema = z.object({
  summary: z.string().describe("今週の動向の要約（300字以内）"),
  items: z.array(z.object({
    title: z.string(), topic: z.enum(["中小企業DX", "AI", "地方創生", "経営", "補助金・支援制度", "業界課題"]),
    summary: z.string().describe("事実の要約（推測を含めない）"),
    url: z.string().describe("調査本文に出てきた出典URL（無ければ空文字）"),
    publisher: z.string(), published_at: z.string().describe("公開日 YYYY-MM-DD。不明なら空文字"),
    angle_for_mare: z.string().describe("MAREの投稿にどう活かせるか"),
  })),
});

export async function runTrendResearch(ctx: Ctx, instruction?: string, workflowRunId?: string) {
  const today = new Date().toISOString().slice(0, 10);
  return runAgent(ctx, "trend", { instruction, workflowRunId, input: { today } }, async (runId) => {
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    const res = await research({
      orgId: ctx.orgId, maxSearches: 8,
      system: `${brandBrief(brand, guidelines)}\n\nあなたは市場・トレンドリサーチ担当です。`,
      prompt: `今日は ${today} です。日本の中小企業・地域企業に関する直近1〜2か月の動向を Web 検索で調べてください。
対象: 中小企業DX、AI活用、地方創生、企業経営、補助金・支援制度、地域の卸売・製造・水産加工業の課題。
${instruction ? `担当者からの追加指示: ${instruction}\n` : ""}
各項目について、事実・発行元・公開日・URL を明記してください。公開日が確認できないものは「公開日不明」と書き、古い情報を最新として扱わないこと。`,
    });
    const st = await generate({
      orgId: ctx.orgId, schema: TrendSchema, effort: "low",
      system: "調査メモを構造化します。メモに無い情報・URLを追加しないこと。",
      prompt: `次の調査メモを構造化してください。\n\n<調査メモ>\n${res.text}\n</調査メモ>\n\n検索で実際に得られたURL一覧:\n${res.sources.map((s) => `- ${s.title} ${s.url} (${s.pageAge ?? "日付不明"})`).join("\n")}`,
    });
    const items = st.data.items.map((i) => ({ ...i, verified: res.sources.some((s) => normalize(s.url) === normalize(i.url)) }));
    const reportId = await saveReport(ctx, "trend", `トレンド調査 ${today}`, st.data.summary, { items }, runId,
      items.filter((i) => i.url).map((i) => ({ title: i.title, url: i.url, publisher: i.publisher, published_at: i.published_at })), res.sources);
    return { output: { reportId, count: items.length, unverified: items.filter((i) => !i.verified).length }, mode: "live", usage: mergeUsage(res.usage, st.usage) };
  });
}


// ───────────── C: 競合 ─────────────
const CompetitorSchema = z.object({
  summary: z.string(),
  accounts: z.array(z.object({
    id: z.string().describe("入力で与えた競合ID"),
    posting_frequency: z.string().describe("確認できた範囲。不明なら『不明』"),
    main_themes: z.string(), formats: z.string(), design_tendency: z.string(),
    followers: z.number().nullable().describe("公開情報で確認できた場合のみ。不明は null"),
    differentiation: z.string().describe("このアカウントとMAREの差別化ポイント"),
    notable_posts: z.array(z.object({ url: z.string(), theme: z.string(), format: z.string(), hook: z.string(), why_it_works: z.string(), public_reactions: z.string() })),
  })),
  common_patterns: z.array(z.string()),
  untapped_themes: z.array(z.string()).describe("競合があまり扱っていないがMAREが語れるテーマ"),
  differentiation_proposals: z.array(z.string()),
});

export async function runCompetitorResearch(ctx: Ctx, instruction?: string, workflowRunId?: string) {
  const comps = await q<{ id: string; name: string; instagram_handle: string | null; website: string | null; segment: string | null; notes: string | null }>(
    "select id, name, instagram_handle, website, segment, notes from public.competitor_accounts where org_id=$1 order by created_at limit 8", [ctx.orgId]);
  return runAgent(ctx, "competitor", { instruction, workflowRunId, input: { competitors: comps.map((c) => c.name) } }, async (runId) => {
    if (!comps.length) throw new Error("競合アカウントが登録されていません。競合分析画面で調査対象を登録してください");
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    const res = await research({
      orgId: ctx.orgId, maxSearches: 10,
      system: `${brandBrief(brand, guidelines)}\n\nあなたは競合リサーチ担当です。公開されている情報だけを扱い、非公開情報や推測を事実として書かないこと。`,
      prompt: `次のアカウント・企業の Instagram 等での発信内容を、公開情報の範囲で調べてください。
${comps.map((c) => `- [${c.id}] ${c.name} ${c.instagram_handle ? `@${c.instagram_handle}` : ""} ${c.website ?? ""} 区分:${c.segment ?? "-"} メモ:${c.notes ?? "-"}`).join("\n")}
${instruction ? `担当者からの追加指示: ${instruction}\n` : ""}
調べる項目: 投稿頻度、主なテーマ、投稿形式、公開されている反応数、フォロワー数（公開されている場合のみ）、表現方法、デザイン傾向。
確認できなかった項目は「確認できず」と明記してください。`,
    });
    const st = await generate({
      orgId: ctx.orgId, schema: CompetitorSchema, effort: "medium",
      system: "競合調査メモを構造化し、MAREの差別化提案を作ります。メモに無い数値・URLを追加しないこと。",
      prompt: `${brandBrief(brand, guidelines)}\n\n<調査メモ>\n${res.text}\n</調査メモ>\n\n検索で得られたURL:\n${res.sources.map((s) => `- ${s.url}`).join("\n")}\n\n競合ID: ${comps.map((c) => `${c.id}=${c.name}`).join(", ")}`,
    });
    const verified = new Set(res.sources.map((s) => normalize(s.url)));
    for (const a of st.data.accounts) {
      if (!comps.some((c) => c.id === a.id)) continue;
      await q(
        `update public.competitor_accounts set posting_frequency=$3, main_themes=$4, formats=$5, design_tendency=$6, differentiation=$7,
           followers=coalesce($8, followers), followers_checked_at=case when $8::int is null then followers_checked_at else current_date end,
           source='web_research', updated_at=now() where org_id=$1 and id=$2`,
        [ctx.orgId, a.id, a.posting_frequency, a.main_themes, a.formats, a.design_tendency, a.differentiation, a.followers]);
      for (const p of a.notable_posts) {
        if (!p.url || !verified.has(normalize(p.url))) continue; // 検索で確認できない URL は保存しない
        await q(
          `insert into public.competitor_posts(org_id, competitor_id, post_url, format, theme, hook, public_reactions, why_it_works)
           values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.orgId, a.id, p.url, p.format, p.theme, p.hook, p.public_reactions, p.why_it_works]);
      }
    }
    const reportId = await saveReport(ctx, "competitor", `競合調査 ${new Date().toISOString().slice(0, 10)}`, st.data.summary,
      { common_patterns: st.data.common_patterns, untapped_themes: st.data.untapped_themes, differentiation_proposals: st.data.differentiation_proposals },
      runId, res.sources.map((s) => ({ title: s.title, url: s.url, published_at: null })), res.sources);
    return { output: { reportId, accounts: st.data.accounts.length }, mode: "live", usage: mergeUsage(res.usage, st.usage) };
  });
}
