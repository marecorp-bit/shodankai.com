// G コピーライター / J 動画 / H クリエイティブ / I ファクトチェック / B ブランドチェック
import "server-only";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { q, one } from "../db";
import type { Ctx } from "../context";
import { loadBrand, brandBrief, categoryLabel } from "../brand";
import { claudeAvailable, generate, research, mergeUsage, LlmUnavailable } from "../llm";
import { SlideSchema, ReelSchema, type Post, type Slide, getPost } from "../posts";
import { ruleCheck, type Finding } from "./rules";
import { runAgent } from "./runner";

export interface Idea { id: string; title: string; category: string; format: string; angle: string | null; target: string | null; series: string | null; planned_date: string | null }

const CopySchema = z.object({
  title: z.string().describe("投稿タイトル（管理用、30文字以内）"),
  hook: z.string().describe("1枚目で手を止めさせる一文"),
  slides: z.array(SlideSchema).describe("カルーセルは6〜8枚。1枚目cover、最後はcta。単一画像は1枚。リールは表紙1枚"),
  caption: z.string().describe("キャプション（400〜900文字。冒頭2行で要点、具体例、最後に保存・相談の導線。ハッシュタグは含めない）"),
  hashtags: z.array(z.string()).describe("5〜12個。# から始める。#MARE を含める"),
  cta: z.string().describe("次の行動（保存・プロフィールから相談など）"),
  story_text: z.string().describe("ストーリーズで告知する短文（60文字以内）"),
});

const WRITER_SYSTEM = `あなたは MARE のコピーライターです。
- 読者は地域企業の経営者・事業責任者。忙しい人が1枚目で手を止め、最後まで読み、保存したくなる構成にする。
- 抽象的な精神論で終わらせず、現場の具体的な場面（例: 月末に紙の出荷伝票をExcelへ転記している）や実務で使える視点を入れる。
- AI特有の不自然な表現（「いかがでしたか」「〜しましょう！」の連発、「様々な」「魅力的」の多用、過剰な比喩）を避ける。
- MAREの実績・導入効果・数値は「承認済みの事実」にあるものだけ。外部の統計を使う場合はスライドの note に発行元と公開年を書く。確信が持てない数値は使わない。
- スライドの文字に絵文字は使わない（画像で表示できない）。見出し28文字以内、本文120文字以内。`;

function offlineDraft(idea: Idea, contactCta: string): z.infer<typeof CopySchema> {
  const slides: Slide[] = [
    { kind: "cover", heading: idea.title, body: "", bullets: [], note: "" },
    { kind: "point", heading: "【要執筆】論点1", body: "【要執筆】", bullets: [], note: "" },
    { kind: "point", heading: "【要執筆】論点2", body: "【要執筆】", bullets: [], note: "" },
    { kind: "list", heading: "【要執筆】まとめ", body: "", bullets: ["【要執筆】", "【要執筆】", "【要執筆】"], note: "" },
    { kind: "cta", heading: "地域と未来をつなぐ、価値の接続点", body: contactCta, bullets: [], note: "" },
  ];
  return { title: idea.title, hook: "", slides, caption: `【要執筆】${idea.angle ?? ""}`, hashtags: ["#MARE", "#地域企業", "#中小企業DX", "#業務改善", "#地方創生"], cta: contactCta, story_text: "" };
}

/** G: 企画から投稿案を作る（Claude 未接続時は【要執筆】入りの下書き枠） */
export async function runCopywriter(ctx: Ctx, idea: Idea, opts: { workflowRunId?: string; instruction?: string } = {}) {
  return runAgent(ctx, "copywriter", { workflowRunId: opts.workflowRunId, instruction: opts.instruction, input: { ideaId: idea.id, title: idea.title } }, async () => {
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    if (!claudeAvailable()) return { output: offlineDraft(idea, brand.company_info.contact_cta ?? "プロフィールのリンクからご相談ください"), mode: "offline" as const };
    const research = await q<{ title: string; summary: string }>(
      "select title, summary from public.research_reports where org_id=$1 and kind='trend' order by created_at desc limit 2", [ctx.orgId]);
    const r = await generate({
      orgId: ctx.orgId, schema: CopySchema, effort: "high",
      system: `${brandBrief(brand, guidelines)}\n\n${WRITER_SYSTEM}`,
      prompt: `次の企画の Instagram 投稿（形式: ${idea.format}）を書いてください。
タイトル案: ${idea.title}
カテゴリ: ${categoryLabel(brand, idea.category)}
切り口: ${idea.angle ?? ""}
届けたい相手: ${idea.target ?? ""}
シリーズ: ${idea.series ?? "なし"}
参考になる直近の動向（使う場合は出典を note に）: ${research.map((x) => `${x.title}: ${x.summary}`).join(" / ") || "なし"}
${opts.instruction ? `担当者からの指示: ${opts.instruction}` : ""}`,
    });
    return { output: r.data, mode: "live" as const, usage: r.usage };
  });
}

/** G: 指摘・修正指示を反映して書き直す */
export async function runRevision(ctx: Ctx, post: Post, feedback: string, opts: { workflowRunId?: string } = {}) {
  return runAgent(ctx, "copywriter", { workflowRunId: opts.workflowRunId, instruction: feedback, input: { postId: post.id, version: post.version } }, async () => {
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    const r = await generate({
      orgId: ctx.orgId, schema: CopySchema, effort: "high",
      system: `${brandBrief(brand, guidelines)}\n\n${WRITER_SYSTEM}`,
      prompt: `次の投稿案を、指摘・修正指示に従って書き直してください。指摘されていない良い部分は保つこと。
<現在の投稿案>\n${JSON.stringify({ title: post.title, hook: post.hook, slides: post.slides, caption: post.caption, hashtags: post.hashtags, cta: post.cta, story_text: post.story_text })}\n</現在の投稿案>
<指摘・修正指示>\n${feedback}\n</指摘・修正指示>`,
    });
    return { output: r.data, mode: "live" as const, usage: r.usage };
  });
}

/** J: リール台本 */
export async function runVideo(ctx: Ctx, post: Post, opts: { workflowRunId?: string } = {}) {
  return runAgent(ctx, "video", { workflowRunId: opts.workflowRunId, input: { postId: post.id } }, async () => {
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    const r = await generate({
      orgId: ctx.orgId, schema: ReelSchema, effort: "medium",
      system: `${brandBrief(brand, guidelines)}\n\nあなたは動画クリエイターです。15〜45秒のリール台本を作ります。最初の2秒で要点を示し、テロップは1行16文字以内。撮影は担当者がスマートフォンで行える内容にする。`,
      prompt: `次の投稿内容をリールにしてください。\n${JSON.stringify({ title: post.title, hook: post.hook, slides: post.slides, caption: post.caption })}`,
    });
    return { output: r.data, mode: "live" as const, usage: r.usage };
  });
}

/** H: カルーセル画像（文字はプログラム描画）。任意で OpenAI の文字なし背景を表紙に使う */
export async function runCreative(ctx: Ctx, post: Post, opts: { workflowRunId?: string; aiBackground?: boolean } = {}) {
  return runAgent(ctx, "creative", { workflowRunId: opts.workflowRunId, input: { postId: post.id, version: post.version } }, async () => {
    const { brand } = await loadBrand(ctx.orgId);
    await q("update public.content_assets set is_current=false where org_id=$1 and post_id=$2 and is_current", [ctx.orgId, post.id]);
    let background: string | null = null; let bgPrompt: string | null = null; let mode: "rule" | "live" = "rule";
    if (opts.aiBackground && process.env.OPENAI_API_KEY) {
      const { default: OpenAI } = await import("openai");
      const openai = new OpenAI();
      bgPrompt = `Abstract, calm editorial background for a Japanese business Instagram post about "${post.title}". Subtle regional Japanese landscape or workplace motif, deep navy ${brand.colors.primary} and teal ${brand.colors.accent} tones, soft light, lots of empty space. Absolutely no text, letters, numbers, logos or watermarks.`;
      const img = await openai.images.generate({ model: process.env.OPENAI_IMAGE_MODEL || "gpt-image-1", prompt: bgPrompt, size: "1024x1536", n: 1 });
      const b64 = img.data?.[0]?.b64_json;
      if (b64) {
        const dir = path.join(process.cwd(), ".data", "storage", ctx.orgId);
        fs.mkdirSync(dir, { recursive: true });
        background = path.join(ctx.orgId, `${post.id}-v${post.version}-bg.png`);
        fs.writeFileSync(path.join(process.cwd(), ".data", "storage", background), Buffer.from(b64, "base64"));
        await q(`insert into public.content_assets(org_id, post_id, kind, position, post_version, width, height, storage_path, generator, prompt, license)
                 values ($1,$2,'background',0,$3,1024,1536,$4,$5,$6,'OpenAI 利用規約に基づく生成物（文字なし）')`,
          [ctx.orgId, post.id, post.version, background, `openai:${process.env.OPENAI_IMAGE_MODEL || "gpt-image-1"}`, bgPrompt]);
        mode = "live";
      }
    }
    const total = post.slides.length;
    for (const [i, s] of post.slides.entries()) {
      const spec = { slide: s, index: i + 1, total, colors: brand.colors, brandName: brand.brand_name, concept: brand.concept,
        category: categoryLabel(brand, post.category), background: i === 0 ? background : null };
      await q(`insert into public.content_assets(org_id, post_id, kind, position, post_version, render_spec, generator, license)
               values ($1,$2,'slide',$3,$4,$5::jsonb,'programmatic','自社制作（Noto Sans JP: SIL Open Font License 1.1）')`,
        [ctx.orgId, post.id, i, post.version, JSON.stringify(spec)]);
    }
    return { output: { slides: total, background: !!background }, mode };
  });
}

const CheckSchema = z.object({
  passed: z.boolean(),
  score: z.number().describe("0〜100"),
  findings: z.array(z.object({
    severity: z.enum(["error", "warning", "info"]), field: z.string(), excerpt: z.string(), issue: z.string(), suggestion: z.string(),
    source_url: z.string().describe("根拠URL（調査メモにあるもののみ。無ければ空文字）"),
  })),
});

async function saveCheck(ctx: Ctx, post: Post, kind: string, passed: boolean, score: number | null, findings: Finding[], runId: string | null) {
  await q(`insert into public.content_checks(org_id, post_id, post_version, kind, passed, score, findings, agent_run_id) values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [ctx.orgId, post.id, post.version, kind, passed, score, JSON.stringify(findings), runId]);
}

/** 機械チェック（必ず実行） */
export async function runRuleCheck(ctx: Ctx, post: Post, workflowRunId?: string) {
  return runAgent(ctx, "orchestrator", { workflowRunId, instruction: "機械チェック", input: { postId: post.id, version: post.version } }, async (runId) => {
    const { guidelines } = await loadBrand(ctx.orgId);
    const r = ruleCheck(post, guidelines);
    await saveCheck(ctx, post, "rule", r.passed, null, r.findings, runId);
    return { output: r, mode: "rule" as const };
  });
}

/** I: ファクトチェック（Web検索で裏付け） */
export async function runFactCheck(ctx: Ctx, post: Post, workflowRunId?: string) {
  return runAgent(ctx, "factcheck", { workflowRunId, input: { postId: post.id, version: post.version } }, async (runId) => {
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    const body = JSON.stringify({ slides: post.slides, caption: post.caption, cta: post.cta });
    const res = await research({
      orgId: ctx.orgId, maxSearches: 5,
      system: `${brandBrief(brand, guidelines)}\n\nあなたはファクトチェック担当です。`,
      prompt: `次の投稿案に含まれる事実の主張（数値・統計・制度・固有名詞・時期・MAREの実績やサービス説明）を列挙し、それぞれ Web 検索や承認済みの事実で確認してください。
確認できないもの、古い情報、誤解を招く表現を指摘してください。意見や理念の表明は対象外です。
<投稿案>\n${body}\n</投稿案>`,
    });
    const st = await generate({
      orgId: ctx.orgId, schema: CheckSchema, effort: "medium",
      system: "ファクトチェックメモを構造化します。確認できない事実の主張は error、補足が望ましいものは warning。主張が無ければ passed=true。",
      prompt: `<メモ>\n${res.text}\n</メモ>\n検索で得られたURL:\n${res.sources.map((s) => s.url).join("\n")}`,
    });
    const urls = new Set(res.sources.map((s) => s.url));
    const findings: Finding[] = st.data.findings.map((f) => ({ ...f, source_url: f.source_url && urls.has(f.source_url) ? f.source_url : undefined }));
    const passed = st.data.passed && !findings.some((f) => f.severity === "error");
    await saveCheck(ctx, post, "fact", passed, st.data.score, findings, runId);
    return { output: { passed, findings: findings.length }, mode: "live" as const, usage: mergeUsage(res.usage, st.usage) };
  });
}

/** B: ブランドチェック */
export async function runBrandCheck(ctx: Ctx, post: Post, workflowRunId?: string) {
  return runAgent(ctx, "brand", { workflowRunId, input: { postId: post.id, version: post.version } }, async (runId) => {
    const { brand, guidelines } = await loadBrand(ctx.orgId);
    const r = await generate({
      orgId: ctx.orgId, schema: CheckSchema, effort: "medium",
      system: `${brandBrief(brand, guidelines)}\n\nあなたはブランド戦略担当です。投稿が MARE の理念・世界観・トーンに合っているか、具体性があるか、宣伝色が強すぎないか、AIらしい不自然な文章になっていないか、他社の模倣になっていないかを評価します。70点以上かつ error なしで合格。ブランド方針そのものは変更しないこと（提案は suggestion に書く）。`,
      prompt: `<投稿案>\n${JSON.stringify({ title: post.title, category: categoryLabel(brand, post.category), hook: post.hook, slides: post.slides, caption: post.caption, hashtags: post.hashtags, cta: post.cta })}\n</投稿案>`,
    });
    const passed = r.data.passed && r.data.score >= 70 && !r.data.findings.some((f) => f.severity === "error");
    await saveCheck(ctx, post, "brand", passed, r.data.score, r.data.findings.map((f) => ({ ...f, source_url: undefined })), runId);
    return { output: { passed, score: r.data.score }, mode: "live" as const, usage: r.usage };
  });
}

export async function latestChecks(ctx: Ctx, postId: string, version: number) {
  return q<{ kind: string; passed: boolean; score: number | null; findings: Finding[]; created_at: string }>(
    `select distinct on (kind) kind, passed, score, findings, created_at from public.content_checks
     where org_id=$1 and post_id=$2 and post_version=$3 order by kind, created_at desc`, [ctx.orgId, postId, version]);
}

export async function reloadPost(ctx: Ctx, id: string) {
  const p = await getPost(ctx, id);
  if (!p) throw new Error("投稿が見つかりません");
  return p;
}
export { LlmUnavailable, one };
