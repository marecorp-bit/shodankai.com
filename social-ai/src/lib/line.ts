import "server-only";
// LINE 通知（担当者だけが友だちの公式アカウントへ broadcast）。
// LINE_CHANNEL_ACCESS_TOKEN（環境変数）または送信プロキシが認証を付与する。
// 安全策：友だち数が LINE_MAX_FOLLOWERS（既定1）を超えていたら送らない。失敗しても本処理は止めない。
export const lineEnabled = () => process.env.LINE_NOTIFY === "1";

export async function lineNotify(text: string): Promise<{ sent: boolean; reason?: string }> {
  if (!lineEnabled()) return { sent: false, reason: "LINE_NOTIFY が無効" };
  const headers = { Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN || "proxy-injected"}`, "Content-Type": "application/json" };
  try {
    const d = new Date(Date.now() - 86400000 + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, "");
    const ins = await fetch(`https://api.line.me/v2/bot/insight/followers?date=${d}`, { headers, signal: AbortSignal.timeout(15000) });
    if (ins.ok) {
      const j = await ins.json();
      const followers = j.status === "ready" ? j.followers - (j.blocks || 0) : null;
      const max = Number(process.env.LINE_MAX_FOLLOWERS || 1);
      if (followers !== null && followers > max) return { sent: false, reason: `友だち数 ${followers} が上限 ${max} を超えています` };
    }
    const msg = text.length > 4900 ? text.slice(0, 4890) + "\n…" : text;
    const r = await fetch("https://api.line.me/v2/bot/message/broadcast", {
      method: "POST", headers, body: JSON.stringify({ messages: [{ type: "text", text: msg }] }), signal: AbortSignal.timeout(15000) });
    return r.ok ? { sent: true } : { sent: false, reason: `HTTP ${r.status}` };
  } catch (e) {
    return { sent: false, reason: (e as Error).message };
  }
}
