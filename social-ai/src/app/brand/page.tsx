import { q } from "@/lib/db";
import { getCtx, integrations } from "@/lib/context";
import { loadBrand } from "@/lib/brand";
import { Card, PageHeader, Flash, fmtDate } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { saveBrandAction, addGuidelineAction, removeGuidelineAction, saveSettingsAction } from "../actions";

const KIND: Record<string, string> = { approved_fact: "承認済みの事実（実績・数値）", banned_phrase: "禁止表現", caution_phrase: "注意表現", required_rule: "必須ルール", tone_rule: "トーン規則", visual_rule: "ビジュアル規則" };

export default async function BrandPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const { brand: b, guidelines } = await loadBrand(ctx.orgId);
  const settings = Object.fromEntries((await q<any>("select key, value from public.system_settings where org_id=$1", [ctx.orgId])).map((s) => [s.key, s.value]));
  const ints = await integrations();
  return (
    <>
      <PageHeader title="ブランド設定" sub={`エージェントはこの設定を参照して判断します。ブランド方針を変更できるのは人間だけです。最終更新 ${fmtDate(b.updated_at, true)}`} />
      <Flash sp={sp} />
      <form action={saveBrandAction}>
        <div className="grid g2">
          <Card title="ブランドコンセプト">
            <label>ブランド名</label><input name="brand_name" defaultValue={b.brand_name} />
            <label>コンセプト</label><input name="concept" defaultValue={b.concept} />
            <label>目指す姿</label><textarea name="vision" defaultValue={b.vision ?? ""} />
            <label>基本思想（1行1項目）</label><textarea name="philosophy" defaultValue={b.philosophy.join("\n")} style={{ minHeight: 150 }} />
            <label>文章トーン</label><textarea name="tone" defaultValue={b.tone ?? ""} style={{ minHeight: 110 }} />
          </Card>
          <Card title="ターゲット・目的">
            <label>ターゲット（1行1項目）</label><textarea name="target_audience" defaultValue={b.target_audience.join("\n")} style={{ minHeight: 130 }} />
            <label>運用目的（優先順、1行1項目）</label><textarea name="goals" defaultValue={b.goals.join("\n")} style={{ minHeight: 130 }} />
            <label>会社情報（JSON）</label><textarea name="company_info_json" className="mono" defaultValue={JSON.stringify(b.company_info, null, 2)} style={{ minHeight: 130 }} />
          </Card>
          <Card title="ブランドカラー・ロゴ・フォント">
            <div className="grid g3">{["primary", "accent", "highlight", "background", "text", "muted"].map((k) => (
              <div key={k}><label><span className="swatch" style={{ background: b.colors[k] }} />{k}</label><input name={`color_${k}`} defaultValue={b.colors[k]} /></div>))}</div>
            <label>ロゴ画像URL（任意）</label><input name="logo_url" defaultValue={b.logo_url ?? ""} />
            <div className="row"><div><label>見出しフォント</label><input name="font_heading" defaultValue={b.fonts.heading ?? ""} /></div><div><label>本文フォント</label><input name="font_body" defaultValue={b.fonts.body ?? ""} /></div></div>
            <p className="small muted">画像の文字は埋め込みの Noto Sans JP（SIL Open Font License 1.1・商用利用可）で描画します。</p>
          </Card>
          <Card title="投稿カテゴリと比率（合計100%・初期仮説）">
            <textarea name="category_mix_json" className="mono" defaultValue={JSON.stringify(b.category_mix, null, 2)} style={{ minHeight: 220 }} />
            <label>テーマ帳（カテゴリごとのテーマ例・JSON）</label>
            <textarea name="theme_bank_json" className="mono" defaultValue={JSON.stringify(b.theme_bank, null, 2)} style={{ minHeight: 220 }} />
          </Card>
        </div>
        <Card title="サービス情報（facts には確認済みの事実だけを書く）">
          <textarea name="services_json" className="mono" defaultValue={JSON.stringify(b.services, null, 2)} style={{ minHeight: 260 }} />
        </Card>
        <div style={{ marginBottom: 24 }}><SubmitButton>ブランド設定を保存</SubmitButton></div>
      </form>

      <Card title="ガイドライン（禁止表現・ルール・承認済みの事実）" id="guidelines">
        <table><thead><tr><th>種類</th><th>内容</th><th>補足</th><th></th></tr></thead><tbody>
          {guidelines.map((g) => <tr key={g.id}><td className="small">{KIND[g.kind]}</td><td>{g.content}</td><td className="small muted">{g.note}</td>
            <td><form action={removeGuidelineAction}><input type="hidden" name="id" value={g.id} /><SubmitButton className="btn btn-danger btn-sm">無効化</SubmitButton></form></td></tr>)}
        </tbody></table>
        <form action={addGuidelineAction} className="row" style={{ marginTop: 12, alignItems: "flex-end" }}>
          <div style={{ flex: "none", width: 220 }}><label>種類</label><select name="kind">{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div style={{ flex: 2 }}><label>内容</label><input name="content" placeholder="例（承認済みの事実）: 〇〇様の掲載承認済みの導入事例の文言" /></div>
          <div><label>補足</label><input name="note" /></div>
          <span style={{ flex: "none" }}><SubmitButton>追加</SubmitButton></span>
        </form>
      </Card>

      <Card title="運用設定" id="settings">
        <form action={saveSettingsAction}>
          <div className="grid g4">
            <div><label>月間 API 予算（USD）</label><input name="monthly_budget_usd" type="number" min={1} defaultValue={settings.monthly_budget_usd} /></div>
            <div><label>週あたり投稿数（3〜5）</label><input name="posts_per_week" type="number" min={3} max={5} defaultValue={settings.posts_per_week} /></div>
            <div><label>Claude モデル</label><input name="claude_model" defaultValue={settings.claude_model} /></div>
            <div><label>&nbsp;</label><label className="checkbox"><input type="checkbox" name="use_ai_backgrounds" defaultChecked={settings.use_ai_backgrounds === true} />表紙にAI背景を自動生成（OpenAI）</label></div>
          </div>
          <div style={{ marginTop: 12 }}><SubmitButton>設定を保存</SubmitButton></div>
        </form>
        <h3>外部サービス</h3>
        <table><tbody>{ints.map((i) => <tr key={i.key}><td>{i.name}</td><td><span className={`badge ${i.connected ? "run-succeeded" : "run-skipped"}`}>{i.connected ? "接続" : "未接続"}</span></td><td className="small muted">{i.detail}</td></tr>)}</tbody></table>
        <p className="small muted">APIキーは環境変数で設定します（画面やDBには保存しません）。.env.example を参照してください。</p>
      </Card>
    </>
  );
}
