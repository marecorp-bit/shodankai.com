import "server-only";
// Instagram API with Instagram Login（graph.instagram.com）
// 公式の Content Publishing API のみを使用する。スクレイピングやブラウザ自動操作は行わない。
// IG_MOCK=1 のときは外部に通信せず、成功を模擬する（検証用。モックの公開は「公開済み」と表示しない）。
import { one, q } from "./db";
import { decrypt, encrypt, hasAppSecret } from "./secret";
import type { Ctx } from "./context";

export const IG_VERSION = process.env.IG_API_VERSION || "v27.0";
const BASE = `https://graph.instagram.com/${IG_VERSION}`;
export const igMock = () => process.env.IG_MOCK === "1";

export class IgError extends Error {
  constructor(msg: string, public status: number, public code?: number, public transient = false) { super(msg); }
}

export type IgAccount = {
  id: string; ig_user_id: string | null; username: string | null; connection_status: string;
  token_encrypted: string | null; token_updated_at: string | null; token_expires_at: string | null;
  account_type: string | null; last_checked_at: string | null; last_error: string | null;
};

export async function getAccount(ctx: Ctx) {
  return one<IgAccount>("select * from public.instagram_accounts where org_id=$1 order by created_at limit 1", [ctx.orgId]);
}

/** DB の暗号化トークン → 環境変数 IG_ACCESS_TOKEN の順に使う。ブラウザには返さない。 */
export async function getToken(ctx: Ctx): Promise<string | null> {
  if (igMock()) return "mock-token";
  const a = await getAccount(ctx);
  if (a?.token_encrypted && hasAppSecret()) { try { return decrypt(a.token_encrypted); } catch { /* fall through */ } }
  return process.env.IG_ACCESS_TOKEN || null;
}

let mockSeq = 0;
async function call<T>(token: string, method: "GET" | "POST", path: string, params: Record<string, string> = {}): Promise<T> {
  if (igMock()) return mockCall(path, params) as T;
  const url = new URL(path.startsWith("http") ? path : BASE + path);
  const body = new URLSearchParams({ ...params, access_token: token });
  let res: Response;
  try {
    res = method === "GET"
      ? await fetch(`${url}${url.search ? "&" : "?"}${body}`, { cache: "no-store", signal: AbortSignal.timeout(30000) })
      : await fetch(url, { method, body, cache: "no-store", signal: AbortSignal.timeout(60000) });
  } catch (e) {
    throw new IgError(`Instagram API に接続できません: ${(e as Error).message}`, 0, undefined, true);
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) {
    const err = j.error || {};
    // 認証エラー（190）は再試行しても直らない。レート制限・一時障害は再試行可
    const transient = res.status >= 500 || [1, 2, 4, 17, 32, 613, 9007].includes(err.code) || err.is_transient === true;
    throw new IgError(`Instagram API エラー (${res.status}${err.code ? `/${err.code}` : ""}): ${err.error_user_msg || err.message || "不明なエラー"}`, res.status, err.code, transient);
  }
  return j as T;
}

function mockCall(path: string, params: Record<string, string>): unknown {
  if (path.startsWith("/me")) return { id: "mock", user_id: "17840000000000000", username: process.env.IG_MOCK_USERNAME || "mare_mock", account_type: "BUSINESS", media_count: 0, followers_count: 0 };
  if (path.endsWith("/content_publishing_limit")) return { data: [{ quota_usage: 0, config: { quota_total: 100, quota_duration: 86400 } }] };
  if (path.endsWith("/media_publish")) return { id: `mock_media_${++mockSeq}` };
  if (path.endsWith("/media")) return { id: `mock_container_${++mockSeq}` };
  if (path.includes("refresh_access_token")) return { access_token: "mock-token", token_type: "bearer", expires_in: 5184000 };
  if (params.fields?.includes("status_code")) return { status_code: "FINISHED", id: path.slice(1) };
  if (params.fields?.includes("permalink")) return { id: path.slice(1), permalink: `https://www.instagram.com/p/MOCK${mockSeq}/` };
  return {};
}

export type Me = { user_id: string; username: string; account_type?: string; media_count?: number; followers_count?: number };
export const me = (token: string) => call<Me>(token, "GET", "/me", { fields: "user_id,username,account_type,media_count,followers_count" });

/** トークンを検証して保存（暗号化）。トークン自体は画面に表示しない。 */
export async function connect(ctx: Ctx, token: string) {
  token = token.trim();
  if (!token) throw new Error("トークンを入力してください");
  if (!hasAppSecret()) throw new Error("APP_SECRET（32文字以上）を環境変数に設定してください。トークンの暗号化に使います");
  const m = await me(token);
  if (m.account_type && !["BUSINESS", "MEDIA_CREATOR", "CREATOR"].includes(m.account_type))
    throw new Error(`プロアカウントではありません（${m.account_type}）。ビジネスまたはクリエイターに切り替えてください`);
  await q(`update public.instagram_accounts set ig_user_id=$2, username=$3, account_type=$4, connection_status='connected',
            token_encrypted=$5, token_updated_at=now(), token_expires_at=now() + interval '60 days', token_secret_ref='db:encrypted',
            last_checked_at=now(), last_error=null where org_id=$1`,
    [ctx.orgId, m.user_id, m.username, m.account_type ?? null, encrypt(token)]);
  return m;
}

export async function disconnect(ctx: Ctx) {
  await q(`update public.instagram_accounts set connection_status='not_connected', token_encrypted=null, token_secret_ref=null,
           token_expires_at=null, last_error=null where org_id=$1`, [ctx.orgId]);
}

/** 接続確認。環境変数のトークンだけでも動くようにアカウント情報を更新する */
export async function check(ctx: Ctx) {
  const token = await getToken(ctx);
  if (!token) throw new Error("Instagram のアクセストークンが未設定です");
  try {
    const m = await me(token);
    await q(`update public.instagram_accounts set ig_user_id=$2, username=$3, account_type=$4, connection_status='connected',
             last_checked_at=now(), last_error=null, token_secret_ref=coalesce(token_secret_ref, 'env:IG_ACCESS_TOKEN') where org_id=$1`,
      [ctx.orgId, m.user_id, m.username, m.account_type ?? null]);
    return m;
  } catch (e) {
    const err = e as IgError;
    await q("update public.instagram_accounts set connection_status=$2, last_checked_at=now(), last_error=$3 where org_id=$1",
      [ctx.orgId, err.code === 190 ? "expired" : "error", err.message]);
    throw e;
  }
}

/** 長期トークンの更新（発行から24時間以上・期限内のみ可能）。DB 保存トークンのみ対象 */
export async function refresh(ctx: Ctx) {
  const a = await getAccount(ctx);
  if (!a?.token_encrypted) return { skipped: "DB に保存されたトークンがありません（環境変数のトークンは手動で更新してください）" };
  if (a.token_updated_at && Date.now() - new Date(a.token_updated_at).getTime() < 7 * 86400000) return { skipped: "更新から7日未満のため不要" };
  const token = decrypt(a.token_encrypted);
  const r = await call<{ access_token: string; expires_in: number }>(token, "GET",
    "https://graph.instagram.com/refresh_access_token", { grant_type: "ig_refresh_token" });
  await q(`update public.instagram_accounts set token_encrypted=$2, token_updated_at=now(),
           token_expires_at=now() + make_interval(secs => $3), connection_status='connected', last_error=null where org_id=$1`,
    [ctx.orgId, encrypt(r.access_token), r.expires_in]);
  return { refreshed: true, expiresInDays: Math.round(r.expires_in / 86400) };
}

export async function publishingQuota(token: string, igId: string) {
  const r = await call<{ data: { quota_usage: number; config?: { quota_total: number } }[] }>(token, "GET", `/${igId}/content_publishing_limit`, { fields: "quota_usage,config" });
  const d = r.data?.[0];
  return { used: d?.quota_usage ?? 0, total: d?.config?.quota_total ?? 50 };
}

export const createChild = (token: string, igId: string, imageUrl: string) =>
  call<{ id: string }>(token, "POST", `/${igId}/media`, { image_url: imageUrl, is_carousel_item: "true" });
export const createCarousel = (token: string, igId: string, children: string[], caption: string) =>
  call<{ id: string }>(token, "POST", `/${igId}/media`, { media_type: "CAROUSEL", children: children.join(","), caption });
export const createSingle = (token: string, igId: string, imageUrl: string, caption: string) =>
  call<{ id: string }>(token, "POST", `/${igId}/media`, { image_url: imageUrl, caption });
export const containerStatus = (token: string, id: string) =>
  call<{ status_code: "FINISHED" | "IN_PROGRESS" | "ERROR" | "EXPIRED" | "PUBLISHED"; status?: string }>(token, "GET", `/${id}`, { fields: "status_code,status" });
export const publish = (token: string, igId: string, creationId: string) =>
  call<{ id: string }>(token, "POST", `/${igId}/media_publish`, { creation_id: creationId });
export const permalink = (token: string, mediaId: string) =>
  call<{ permalink?: string }>(token, "GET", `/${mediaId}`, { fields: "permalink" });
