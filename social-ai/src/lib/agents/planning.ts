// E マーケティング戦略 / F コンテンツ企画
import "server-only";
import { z } from "zod";
import { q, one } from "../db";
import type { Ctx } from "../context";
import { loadBrand, brandBrief, type Category } from "../brand";
import { claudeAvailable, generate } from "../llm";
import { runAgent } from "./runner";

const ymd = (d: Date) => d.toISOString().slice(0, 10);
export function nextMonday(now = new Date()) {
  const from = new Date(now.getTime() + 9 * 3600e3); // 日本時間の日付で判定
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const add = ((8 - d.getUTCDay()) % 7) || 7;
  d.setUTCDate(d.getUTCDate() + add);
  return d;
}
const SLOT_DAYS: Record<number, number[]> = { 1: [2], 2: [2, 4], 3: [1, 3, 4], 4: [1, 2, 3, 4], 5: [0, 1, 2, 3, 4], 6: [0, 1, 2, 3, 4, 5], 7: [0, 1, 2, 3, 4, 5, 6] };

async function latestResearch(ctx: Ctx) {
  return q<{ kind: string; title: string; summary: string; body: any; created_at: string }>(
    "select kind, title, summary, body, created_at from public.research_reports where org_id=$1 and created_at > now() - interval '21 days' order by created_at desc limit 4", [ctx.orgId]);
}
async function categoryHistory(ctx: Ctx) {
  return q<{ category: string; n: number }>(
    `select category, count(*)::int n from public.content_ideas where org_id=$1 and status <> 'dropped'
       and coalesce(planned_date, created_at::date) > current_date - 28 group by category`, [ctx.orgId]);
}
async function settingNum(ctx: Ctx, key: string, dflt: number) {
  const s = await one<{ value: number }>("select value from public.system_settings where org_id=$1 and key=$2", [ctx.orgId, key]);
  return Number(s?.value ?? dflt);
}

// ───────────── E: 戦略 ─────────────
const StrategySchema = z.object({
  summary: z.string().describe("今週の方針（200字以内）"),
  objectives: z.array(z.string()),
  category_mix: z.array(z.object({ key: z.string(), label: z.string(), ratio: z.number() })).describe("合計100。初期比率から大きく変える場合は理由を insights に書く"),
  posts_per_week: z.number().describe("3〜5"),
  kpis: z.array(z.string()).describe("フォロワー数だけでなく保存・シェア・プロフィールアクセス・問い合わせを含める"),
  insights: z.array(z.string()).describe("調査から得た示唆と次週への反映点"),
});

export async function runStrategy(ctx: Ctx, instruction?: string, workflowRunId?: string) {
  const weekStart = nextMonday();
  const weekEnd = new Date(weekStart); weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
  return runAgent(ctx, "strategy", { instruction, workflowRunId, input: { week: ymd(weekStart) } }, async (runId) => {
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    const perWeek = await settingNum(ctx, "posts_per_week", 4);
    let data: z.infer<typeof StrategySchema>; let usage; let mode: "live" | "rule" = "rule";
    if (claudeAvailable()) {
      const research = await latestResearch(ctx);
      const hist = await categoryHistory(ctx);
      const r = await generate({
        orgId: ctx.orgId, schema: StrategySchema, effort: "medium",
        system: `${brandBrief(brand, guidelines)}\n\nあなたはマーケティング戦略担当です。フォロワー数だけを目標にせず、信頼獲得・保存・相談につながる設計をする。比率は初期仮説であり、根拠がある場合のみ調整する。`,
        prompt: `${ymd(weekStart)}〜${ymd(weekEnd)} の週の Instagram 方針を立ててください。基本の投稿数は週${perWeek}本（品質優先）。
直近4週のカテゴリ別企画数: ${JSON.stringify(hist)}
直近の調査:\n${research.map((r) => `## ${r.title}\n${r.summary}\n${JSON.stringify(r.body).slice(0, 4000)}`).join("\n") || "（調査結果なし）"}
${instruction ? `担当者からの指示: ${instruction}` : ""}`,
      });
      data = r.data; usage = r.usage; mode = "live";
    } else {
      data = {
        summary: "Claude API 未接続のため、ブランド設定の初期比率をそのまま採用しています（AIによる分析は未実施）。",
        objectives: brand.goals.slice(0, 3), category_mix: brand.category_mix, posts_per_week: perWeek,
        kpis: ["保存数", "シェア数", "プロフィールアクセス", "問い合わせ数"], insights: [],
      };
    }
    const row = await one<{ id: string }>(
      `insert into public.content_strategies(org_id, period_type, period_start, period_end, objectives, category_mix, posts_per_week, kpis, insights, summary, agent_run_id)
       values ($1,'week',$2,$3,$4::jsonb,$5::jsonb,$6,$7::jsonb,$8::jsonb,$9,$10) returning id`,
      [ctx.orgId, ymd(weekStart), ymd(weekEnd), JSON.stringify(data.objectives), JSON.stringify(data.category_mix),
        Math.min(5, Math.max(3, Math.round(data.posts_per_week))), JSON.stringify(data.kpis), JSON.stringify(data.insights), data.summary, runId]);
    return { output: { strategyId: row!.id, ...data }, mode, usage };
  });
}

// ───────────── F: 企画 ─────────────
/** カテゴリ比率と直近の実績から、不足しているカテゴリを優先して枠を割り当てる（決定的） */
export function allocateCategories(mix: Category[], history: Record<string, number>, n: number) {
  const counts = { ...history };
  const picked: string[] = [];
  for (let i = 0; i < n; i++) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0) + 1;
    const scored = mix.map((c) => ({ key: c.key, deficit: (c.ratio / 100) * total - (counts[c.key] ?? 0) - (picked.includes(c.key) ? 0.5 : 0) }))
      .sort((a, b) => b.deficit - a.deficit);
    picked.push(scored[0].key);
    counts[scored[0].key] = (counts[scored[0].key] ?? 0) + 1;
  }
  return picked;
}
const norm = (s: string) => s.replace(/[\s「」『』、。・！？!?（）()]/g, "");

const IdeasSchema = z.object({
  ideas: z.array(z.object({
    slot: z.number().describe("入力の枠番号"),
    title: z.string().describe("投稿タイトル（具体的に。30文字以内）"),
    format: z.enum(["carousel", "reel", "single"]),
    angle: z.string().describe("伝えたいこと・切り口・具体例（150字以内）"),
    target: z.string().describe("主に届けたい相手"),
    series: z.string().describe("シリーズ名（無ければ空文字）"),
  })),
});

export async function runPlanner(ctx: Ctx, opts: { instruction?: string; workflowRunId?: string; strategyId?: string } = {}) {
  return runAgent(ctx, "planner", { instruction: opts.instruction, workflowRunId: opts.workflowRunId, input: { strategyId: opts.strategyId } }, async () => {
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    const strategy = opts.strategyId
      ? await one<any>("select * from public.content_strategies where org_id=$1 and id=$2", [ctx.orgId, opts.strategyId])
      : await one<any>("select * from public.content_strategies where org_id=$1 order by created_at desc limit 1", [ctx.orgId]);
    const weekStart = strategy ? new Date(strategy.period_start) : nextMonday();
    const n = strategy?.posts_per_week ?? (await settingNum(ctx, "posts_per_week", 4));
    const mix: Category[] = strategy?.category_mix?.length ? strategy.category_mix : brand.category_mix;
    const hist = Object.fromEntries((await categoryHistory(ctx)).map((h) => [h.category, h.n]));
    const cats = allocateCategories(mix, hist, n);
    const used = (await q<{ title: string }>("select title from public.content_ideas where org_id=$1 union select title from public.content_posts where org_id=$1", [ctx.orgId])).map((r) => r.title);
    const usedNorm = new Set(used.map(norm));
    const days = SLOT_DAYS[Math.min(7, Math.max(1, n))];
    const slots = cats.map((c, i) => {
      const d = new Date(weekStart); d.setUTCDate(d.getUTCDate() + days[i]);
      const bank = (brand.theme_bank[c] ?? []).filter((t) => ![...usedNorm].some((u) => u.includes(norm(t))));
      return { slot: i + 1, category: c, label: mix.find((m) => m.key === c)?.label ?? c, date: ymd(d), theme: bank[i % Math.max(1, bank.length)] ?? null };
    });

    let ideas: { slot: number; title: string; format: string; angle: string; target: string; series: string }[];
    let usage; let mode: "live" | "rule" = "rule";
    if (claudeAvailable()) {
      const research = await latestResearch(ctx);
      const r = await generate({
        orgId: ctx.orgId, schema: IdeasSchema, effort: "medium",
        system: `${brandBrief(brand, guidelines)}\n\nあなたはコンテンツ企画担当です。過去の投稿と重複しない、具体的で保存したくなる企画を作る。宣伝ではなくMAREの考えと実践が伝わる企画にする。実績や導入効果を前提にした企画は、承認済みの事実がある場合のみ。`,
        prompt: `次の枠ごとに企画を1つずつ作ってください（カテゴリは変えないこと）。
${slots.map((s) => `枠${s.slot}: ${s.date} カテゴリ=${s.label}${s.theme ? ` テーマ候補=${s.theme}` : ""}`).join("\n")}
今週の方針: ${strategy?.summary ?? "なし"}
過去のタイトル（重複禁止）:\n${used.slice(-80).map((t) => `- ${t}`).join("\n") || "なし"}
直近の調査: ${research.map((r) => `${r.title}: ${r.summary}`).join("\n") || "なし"}
${opts.instruction ? `担当者からの指示: ${opts.instruction}` : ""}`,
      });
      ideas = r.data.ideas; usage = r.usage; mode = "live";
    } else {
      ideas = slots.map((s) => ({ slot: s.slot, title: s.theme ?? `${s.label}（テーマ未定）`, format: "carousel",
        angle: s.theme ? `テーマ帳「${s.theme}」から割り当て。切り口は Claude 接続後に具体化、または手入力してください。` : "テーマ帳の候補を使い切りました。手入力してください。",
        target: brand.target_audience[0] ?? "", series: "" }));
    }
    const created: string[] = [];
    for (const s of slots) {
      const idea = ideas.find((x) => x.slot === s.slot);
      if (!idea) continue;
      if (usedNorm.has(norm(idea.title))) idea.title = `${idea.title}（再検討）`;
      const row = await one<{ id: string }>(
        `insert into public.content_ideas(org_id, strategy_id, title, category, format, angle, target, series, planned_date, source)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'agent') returning id`,
        [ctx.orgId, strategy?.id ?? null, idea.title, s.category, idea.format, idea.angle, idea.target, idea.series || null, s.date]);
      created.push(row!.id);
    }
    return { output: { created: created.length, slots, mode }, mode, usage };
  });
}
