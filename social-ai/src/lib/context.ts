import "server-only";
import { one, dbKind } from "./db";
import { DEFAULT_ORG_SLUG, LOCAL_USER_ID } from "./seed";
import { lineEnabled } from "./line";

export interface Ctx { orgId: string; orgName: string; userId: string | null; userName: string }

// Phase 1: 単一組織・単一管理者。Phase 4 で Supabase Auth のセッションから組織・ユーザーを解決する。
export async function getCtx(): Promise<Ctx> {
  const slug = process.env.ORG_SLUG || DEFAULT_ORG_SLUG;
  const org = await one<{ id: string; name: string }>("select id, name from public.organizations where slug = $1", [slug]);
  if (!org) throw new Error(`組織 ${slug} が見つかりません`);
  const local = (await dbKind()) === "pglite";
  return { orgId: org.id, orgName: org.name, userId: local ? LOCAL_USER_ID : null, userName: process.env.ADMIN_NAME || "MARE担当者" };
}

export interface Integration { key: string; name: string; connected: boolean; detail: string; phase: number }

export async function integrations(): Promise<Integration[]> {
  const kind = await dbKind();
  return [
    { key: "claude", name: "Claude API", phase: 1, connected: !!process.env.ANTHROPIC_API_KEY,
      detail: process.env.ANTHROPIC_API_KEY ? `モデル ${process.env.CLAUDE_MODEL || "claude-opus-5-5"}` : "ANTHROPIC_API_KEY 未設定：文章生成・AIチェック・Web調査は実行されません" },
    { key: "openai", name: "OpenAI 画像生成", phase: 1, connected: !!process.env.OPENAI_API_KEY,
      detail: process.env.OPENAI_API_KEY ? `モデル ${process.env.OPENAI_IMAGE_MODEL || "gpt-image-1"}（文字なし背景のみ）` : "OPENAI_API_KEY 未設定：スライドはプログラム描画のみ" },
    { key: "db", name: "データベース", phase: 1, connected: kind === "postgres",
      detail: kind === "postgres" ? "Supabase Postgres（DATABASE_URL）" : "ローカル PGlite（.data/pglite）で動作中。Supabase 未接続" },
    await (async () => {
      const mock = process.env.IG_MOCK === "1";
      const a = await one<{ connection_status: string; username: string | null }>(
        "select connection_status, username from public.instagram_accounts where org_id=(select id from public.organizations where slug=$1) limit 1",
        [process.env.ORG_SLUG || DEFAULT_ORG_SLUG]);
      const ok = a?.connection_status === "connected";
      return { key: "instagram", name: "Instagram（Meta API）", phase: 2, connected: ok && !mock,
        detail: mock ? "モックモード（IG_MOCK=1）：実際には投稿されません" : ok ? `接続済み @${a!.username}。承認済みの予約投稿を自動公開します` : `未接続（${a?.connection_status ?? "not_connected"}）。予約しても公開されません` };
    })(),
    { key: "line", name: "LINE 通知", phase: 2, connected: lineEnabled(), detail: lineEnabled() ? "承認待ち・公開結果・エラーを LINE に通知" : "LINE_NOTIFY 未設定：通知は管理画面内のみ" },
  ];
}
