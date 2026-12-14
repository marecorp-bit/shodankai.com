import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function key() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 32) throw new Error("APP_SECRET（32文字以上）が未設定です");
  return createHash("sha256").update(s).digest();
}
export const hasAppSecret = () => !!process.env.APP_SECRET && process.env.APP_SECRET.length >= 32;

export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}
export function decrypt(token: string) {
  const [iv, tag, enc] = token.split(".").map((s) => Buffer.from(s, "base64url"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

/** Instagram が画像を取得するための期限付き公開URLの署名 */
export function sign(path: string, expires: number) {
  return createHmac("sha256", key()).update(`${path}:${expires}`).digest("base64url");
}
export function verify(path: string, expires: number, sig: string) {
  if (!Number.isFinite(expires) || expires < Date.now() / 1000) return false;
  const a = Buffer.from(sign(path, expires)), b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function cronAuthorized(req: Request) {
  const s = process.env.CRON_SECRET;
  return !!s && req.headers.get("authorization") === `Bearer ${s}`;
}
