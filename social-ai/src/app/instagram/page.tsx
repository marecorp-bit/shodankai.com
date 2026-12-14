import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { getAccount, igMock, IG_VERSION } from "@/lib/instagram";
import { hasAppSecret } from "@/lib/secret";
import { publicBaseUrl } from "@/lib/publisher";
import { lineEnabled } from "@/lib/line";
import { setting } from "@/lib/agents/orchestrator";
import { Card, PageHeader, Flash, fmtDate } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { connectInstagramAction, checkInstagramAction, disconnectInstagramAction, runJobAction, saveAutopilotAction, testLineAction } from "../actions";

const Ok = ({ ok, children }: { ok: boolean; children: React.ReactNode }) =>
  <li style={{ margin: "6px 0" }}><span className={`sev-${ok ? "info" : "error"}`}>{ok ? "OK" : "未"}</span> {children}</li>;

export default async function InstagramPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const acc = await getAccount(ctx);
  const st = {
    autopilot: await setting(ctx, "autopilot_enabled", false), autoSchedule: await setting(ctx, "auto_schedule_on_approval", true),
    time: await setting(ctx, "publish_time", "19:00"), limit: await setting(ctx, "daily_produce_limit", 2), ahead: await setting(ctx, "produce_days_ahead", 3),
  };
  const jobs = await q<{ message: string; created_at: string; detail: unknown }>(
    "select message, created_at, detail from public.publishing_logs where org_id=$1 and message like '自動運用ジョブ%' order by created_at desc limit 8", [ctx.orgId]);
  const connected = acc?.connection_status === "connected";
  const days = acc?.token_expires_at ? Math.floor((new Date(acc.token_expires_at).getTime() - Date.now()) / 86400e3) : null;
  const env = {
    claude: !!process.env.ANTHROPIC_API_KEY, secret: hasAppSecret(), cron: !!process.env.CRON_SECRET, base: publicBaseUrl(),
    db: !!process.env.DATABASE_URL, admin: !!process.env.ADMIN_PASSWORD, envToken: !!process.env.IG_ACCESS_TOKEN,
  };
  return (
    <>
      <PageHeader title="Instagram・自動運用" sub={`Instagram API with Instagram Login（graph.instagram.com ${IG_VERSION}）。公開されるのは人が承認した投稿だけです。`} />
      <Flash sp={sp} />
      {igMock() && <div className="flash flash-err"><strong>モックモード（IG_MOCK=1）</strong>：Instagram には通信せず、公開処理を模擬します。実際には投稿されません。</div>}

      <div className="grid g2">
        <Card title="接続状況">
          <table><tbody>
            <tr><th>状態</th><td><strong>{connected ? "接続済み" : { expired: "期限切れ", error: "エラー" }[acc?.connection_status ?? ""] ?? "未接続"}</strong></td></tr>
            <tr><th>アカウント</th><td>{acc?.username ? `@${acc.username}` : "—"} <span className="muted small">{acc?.account_type ?? ""}</span></td></tr>
            <tr><th>トークン</th><td className="small">{acc?.token_encrypted ? "管理画面で登録（暗号化保存）" : env.envToken ? "環境変数 IG_ACCESS_TOKEN" : "未登録"}
              {days !== null && <> ／ 期限 {fmtDate(acc!.token_expires_at!)}（残り{days}日・自動更新）</>}</td></tr>
            <tr><th>最終確認</th><td className="small">{acc?.last_checked_at ? fmtDate(acc.last_checked_at, true) : "—"}</td></tr>
            {acc?.last_error && <tr><th>エラー</th><td className="small sev-error">{acc.last_error}</td></tr>}
          </tbody></table>
          <div className="row" style={{ marginTop: 12 }}>
            <form action={checkInstagramAction}><SubmitButton className="btn btn-sm">接続を確認</SubmitButton></form>
            {acc?.token_encrypted && <form action={disconnectInstagramAction}><SubmitButton className="btn btn-danger btn-sm" confirm="保存したトークンを削除して接続を解除しますか？">接続を解除</SubmitButton></form>}
          </div>
          <form action={connectInstagramAction} style={{ marginTop: 16 }}>
            <label className="small">アクセストークンを登録（入力値は画面に再表示されず、APP_SECRET で暗号化して保存します）</label>
            <div className="row"><input type="password" name="token" autoComplete="off" placeholder="IGAA…" required />
              <span style={{ flex: "none" }}><SubmitButton className="btn btn-sm">検証して保存</SubmitButton></span></div>
          </form>
        </Card>

        <Card title="稼働に必要な設定">
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }} className="small">
            <Ok ok={connected || igMock()}>Instagram プロアカウントと接続（トークン）</Ok>
            <Ok ok={env.secret}>APP_SECRET（トークン暗号化・画像URL署名）</Ok>
            <Ok ok={!!env.base}>PUBLIC_BASE_URL（Instagram が画像を取得する公開URL）{env.base && <span className="muted"> {env.base}</span>}</Ok>
            <Ok ok={env.cron}>CRON_SECRET（定期実行の認証）</Ok>
            <Ok ok={env.claude}>ANTHROPIC_API_KEY（文章生成・AIチェック。未設定だと下書きは空欄付きになります）</Ok>
            <Ok ok={env.db}>DATABASE_URL（Supabase。サーバーレスで履歴を保持するため必須）</Ok>
            <Ok ok={env.admin}>ADMIN_PASSWORD（管理画面の保護）</Ok>
            <Ok ok={lineEnabled()}>LINE 通知（任意）</Ok>
          </ul>
          {lineEnabled() && <form action={testLineAction} style={{ marginTop: 10 }}><SubmitButton className="btn btn-sm">LINE テスト送信</SubmitButton></form>}
        </Card>
      </div>

      <Card title="運用設定" id="settings">
        <form action={saveAutopilotAction}>
          <label className="checkbox"><input type="checkbox" name="autopilot_enabled" defaultChecked={st.autopilot} /> 自動運用を有効にする（週次企画・投稿制作・承認依頼を自動実行）</label>
          <label className="checkbox"><input type="checkbox" name="auto_schedule_on_approval" defaultChecked={st.autoSchedule} /> 承認したら企画の予定日に自動予約する</label>
          <div className="row" style={{ marginTop: 10 }}>
            <label className="small">公開時刻（日本時間）<input name="publish_time" defaultValue={st.time} style={{ width: 90 }} /></label>
            <label className="small">1日の自動制作数<input type="number" name="daily_produce_limit" min={1} max={5} defaultValue={st.limit} style={{ width: 70 }} /></label>
            <label className="small">予定日の何日前に制作<input type="number" name="produce_days_ahead" min={1} max={7} defaultValue={st.ahead} style={{ width: 70 }} /></label>
          </div>
          <div style={{ marginTop: 12 }}><SubmitButton className="btn">保存</SubmitButton></div>
        </form>
        <p className="small muted" style={{ marginTop: 12 }}>
          流れ：木曜 翌週の企画 → 毎朝 予定日が近い企画を制作・チェックして承認依頼（LINE通知）→ <strong>人が承認</strong> → 予定日 {st.time} に自動公開（15分ごとに確認）。
          承認されていない投稿・承認後に内容が変わった投稿は公開されません。
        </p>
      </Card>

      <Card title="ジョブを今すぐ実行" right={<span className="small muted">通常は GitHub Actions が定期実行</span>}>
        <div className="row">
          {([["weekly", "週次企画"], ["daily", "投稿制作・承認依頼"], ["publish", "予約投稿の公開"], ["token", "トークン更新・接続確認"]] as const).map(([k, l]) =>
            <form key={k} action={runJobAction}><input type="hidden" name="job" value={k} /><SubmitButton className="btn btn-sm">{l}</SubmitButton></form>)}
        </div>
        <table style={{ marginTop: 12 }}><tbody>{jobs.map((j, i) => <tr key={i}><td className="small" style={{ width: 140 }}>{fmtDate(j.created_at, true)}</td><td className="small">{j.message}</td>
          <td className="small muted"><code>{JSON.stringify(j.detail).slice(0, 160)}</code></td></tr>)}</tbody></table>
      </Card>
    </>
  );
}
