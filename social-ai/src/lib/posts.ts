import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { q, one } from "./db";
import type { Ctx } from "./context";

export const SlideSchema = z.object({
  kind: z.enum(["cover", "point", "list", "quote", "cta"]).describe("cover=表紙, point=要点1つ, list=箇条書き, quote=言葉・問い, cta=最後の行動喚起"),
  heading: z.string().describe("見出し（28文字以内）"),
  body: z.string().describe("本文（120文字以内。無ければ空文字）"),
  bullets: z.array(z.string()).describe("箇条書き（list のとき3〜5項目、各30文字以内。それ以外は空配列）"),
  note: z.string().describe("出典や補足（外部データを使う場合は発行元と公開年。無ければ空文字）"),
});
export type Slide = z.infer<typeof SlideSchema>;

export const ReelSchema = z.object({
  duration_sec: z.number(),
  scenes: z.array(z.object({ seconds: z.string(), visual: z.string(), narration: z.string(), telop: z.string() })),
  bgm_mood: z.string(),
});
export type Reel = z.infer<typeof ReelSchema>;

export interface Post {
  id: string; org_id: string; idea_id: string | null; title: string; category: string; format: string; hook: string | null;
  slides: Slide[]; caption: string; hashtags: string[]; cta: string | null; reel_script: Reel | null; story_text: string | null;
  status: string; version: number; content_hash: string | null; generated_mode: string; created_at: string; updated_at: string;
}

export const STATUS_LABEL: Record<string, string> = {
  draft: "下書き", checking: "チェック中", needs_revision: "要修正", pending_approval: "承認待ち", approved: "承認済み",
  rejected: "却下", scheduled: "予約済み", published: "公開済み", failed: "公開失敗",
};
export const FORMAT_LABEL: Record<string, string> = { carousel: "カルーセル", single: "単一画像", reel: "リール", story: "ストーリー" };

export function contentHash(p: Pick<Post, "title" | "slides" | "caption" | "hashtags" | "cta" | "reel_script">) {
  return createHash("sha256").update(JSON.stringify([p.title, p.slides, p.caption, p.hashtags, p.cta, p.reel_script ?? null])).digest("hex");
}

export async function getPost(ctx: Ctx, id: string) {
  return one<Post>("select * from public.content_posts where org_id=$1 and id=$2", [ctx.orgId, id]);
}

const TAGS = "(select coalesce(array_agg(x), '{}') from jsonb_array_elements_text($TAGS::jsonb) x)";

/** 内容を更新し、新しいバージョンとして履歴保存する（承認済みでも内容が変われば承認は無効になる） */
export async function saveVersion(ctx: Ctx, postId: string, patch: Partial<Pick<Post, "title" | "hook" | "slides" | "caption" | "hashtags" | "cta" | "reel_script" | "story_text" | "generated_mode">>, reason: string, agentRunId?: string) {
  const cur = await getPost(ctx, postId);
  if (!cur) throw new Error("投稿が見つかりません");
  if (["scheduled", "published"].includes(cur.status)) throw new Error("予約済み・公開済みの投稿は編集できません");
  const next = { ...cur, ...patch };
  const version = cur.version + 1;
  await q(
    `update public.content_posts set title=$3, hook=$4, slides=$5::jsonb, caption=$6, hashtags=${TAGS.replace("$TAGS", "$7")}, cta=$8,
       reel_script=$9::jsonb, story_text=$10, generated_mode=$11, version=$12, status='draft', content_hash=null, updated_at=now()
     where org_id=$1 and id=$2`,
    [ctx.orgId, postId, next.title, next.hook, JSON.stringify(next.slides), next.caption, JSON.stringify(next.hashtags), next.cta,
      JSON.stringify(next.reel_script ?? null), next.story_text, next.generated_mode, version]);
  await snapshot(ctx, postId, version, reason, agentRunId);
  return version;
}

export async function snapshot(ctx: Ctx, postId: string, version: number, reason: string, agentRunId?: string) {
  const p = await getPost(ctx, postId);
  await q(
    `insert into public.content_post_versions(org_id, post_id, version, snapshot, reason, agent_run_id, created_by)
     values ($1,$2,$3,$4::jsonb,$5,$6,$7)`,
    [ctx.orgId, postId, version, JSON.stringify(p), reason, agentRunId ?? null, ctx.userId]);
}

export async function createPost(ctx: Ctx, data: { ideaId: string | null; title: string; category: string; format: string; hook?: string | null;
  slides: Slide[]; caption: string; hashtags: string[]; cta?: string | null; reel_script?: Reel | null; story_text?: string | null; mode: string }, agentRunId?: string) {
  const row = await one<{ id: string }>(
    `insert into public.content_posts(org_id, idea_id, title, category, format, hook, slides, caption, hashtags, cta, reel_script, story_text, generated_mode)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,${TAGS.replace("$TAGS", "$9")},$10,$11::jsonb,$12,$13) returning id`,
    [ctx.orgId, data.ideaId, data.title, data.category, data.format, data.hook ?? null, JSON.stringify(data.slides), data.caption,
      JSON.stringify(data.hashtags), data.cta ?? null, JSON.stringify(data.reel_script ?? null), data.story_text ?? null, data.mode]);
  await snapshot(ctx, row!.id, 1, "generated", agentRunId);
  return row!.id;
}

export async function setStatus(ctx: Ctx, postId: string, status: string) {
  await q("update public.content_posts set status=$3, updated_at=now() where org_id=$1 and id=$2", [ctx.orgId, postId, status]);
}
