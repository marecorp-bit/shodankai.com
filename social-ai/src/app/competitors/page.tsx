import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { claudeAvailable } from "@/lib/llm";
import { Card, PageHeader, Flash, Empty, fmtDate } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { addCompetitorAction, deleteCompetitorAction, addCompetitorPostAction, runAgentAction } from "../actions";
import { ReportView } from "@/components/ReportView";

export default async function Competitors({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const comps = await q<any>("select * from public.competitor_accounts where org_id=$1 order by created_at", [ctx.orgId]);
  const posts = await q<any>("select * from public.competitor_posts where org_id=$1 order by created_at desc", [ctx.orgId]);
  const reports = await q<any>("select * from public.research_reports where org_id=$1 and kind='competitor' order by created_at desc limit 3", [ctx.orgId]);
  return (
    <>
      <PageHeader title="競合分析" sub="同業・DX支援・地方創生・コンサルの公開情報を調べ、MAREが語るべき空白テーマを探します。非公開情報は扱いません。">
        <form action={runAgentAction}><input type="hidden" name="agent" value="competitor" /><input type="hidden" name="back" value="/competitors" />
          <SubmitButton className="btn btn-teal" pending="調査中…（数分）">競合リサーチを実行</SubmitButton></form>
      </PageHeader>
      <Flash sp={sp} />
      {!claudeAvailable() && <div className="flash flash-err">Claude API 未接続のため、自動リサーチは実行されません。下のフォームで公開情報を手動で記録できます。</div>}
      <Card title="差別化提案（最新の調査）">
        {reports.length ? reports.map((r) => <ReportView key={r.id} report={r} />) : <Empty>まだ調査結果はありません</Empty>}
      </Card>
      <Card title={`競合アカウント（${comps.length}）`}>
        {comps.length ? <table>
          <thead><tr><th>名前</th><th>区分</th><th>投稿頻度</th><th>主なテーマ / 形式</th><th>デザイン傾向</th><th>フォロワー</th><th>差別化</th><th></th></tr></thead>
          <tbody>{comps.map((c) => <tr key={c.id}>
            <td><strong>{c.name}</strong>{c.instagram_handle && <div className="small"><a href={`https://www.instagram.com/${c.instagram_handle}/`} target="_blank" rel="noreferrer">@{c.instagram_handle}</a></div>}
              {c.website && <div className="small"><a href={c.website} target="_blank" rel="noreferrer">Web</a></div>}</td>
            <td className="small">{c.segment ?? "-"}</td>
            <td className="small">{c.posting_frequency ?? "未調査"}</td>
            <td className="small">{c.main_themes ?? "-"}<div className="muted">{c.formats}</div></td>
            <td className="small">{c.design_tendency ?? "-"}</td>
            <td className="small">{c.followers != null ? `${c.followers.toLocaleString()}（${fmtDate(c.followers_checked_at)}確認）` : "不明"}</td>
            <td className="small">{c.differentiation ?? "-"}</td>
            <td><form action={deleteCompetitorAction}><input type="hidden" name="id" value={c.id} /><SubmitButton className="btn btn-danger btn-sm" confirm="削除しますか？">削除</SubmitButton></form></td>
          </tr>)}</tbody></table> : <Empty>調査対象が登録されていません。下のフォームから追加してください。</Empty>}
      </Card>
      <div className="grid g2">
        <Card title="調査対象を追加">
          <form action={addCompetitorAction}>
            <div className="row"><div><label>名前 *</label><input name="name" required /></div><div><label>Instagram ID</label><input name="instagram_handle" placeholder="@なしで" /></div></div>
            <div className="row"><div><label>Webサイト</label><input name="website" type="url" /></div>
              <div><label>区分</label><select name="segment"><option>DX支援</option><option>地方創生</option><option>コンサルティング</option><option>地域企業</option><option>SaaS</option><option>その他</option></select></div></div>
            <label>メモ</label><input name="notes" />
            <div style={{ marginTop: 10 }}><SubmitButton>追加</SubmitButton></div>
          </form>
        </Card>
        <Card title="優れた投稿事例を記録（公開情報）">
          {comps.length ? <form action={addCompetitorPostAction}>
            <div className="row"><div><label>アカウント</label><select name="competitor_id">{comps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
              <div><label>投稿URL</label><input name="post_url" type="url" /></div></div>
            <div className="row"><div><label>投稿日</label><input name="posted_on" type="date" /></div><div><label>形式</label><input name="format" placeholder="カルーセル等" /></div>
              <div><label>公開反応数</label><input name="public_reactions" placeholder="いいね 120 等" /></div></div>
            <label>テーマ</label><input name="theme" />
            <label>フック（1枚目の要旨。文章のコピーはしない）</label><input name="hook" />
            <label>なぜ効いているか</label><input name="why_it_works" />
            <div style={{ marginTop: 10 }}><SubmitButton>記録</SubmitButton></div>
          </form> : <Empty>先に調査対象を追加してください</Empty>}
        </Card>
      </div>
      <Card title={`投稿事例（${posts.length}）`}>
        {posts.length ? <table><thead><tr><th>アカウント</th><th>テーマ / フック</th><th>形式</th><th>反応</th><th>なぜ効いているか</th></tr></thead>
          <tbody>{posts.map((p) => <tr key={p.id}><td className="small">{comps.find((c) => c.id === p.competitor_id)?.name}<div>{p.post_url && <a href={p.post_url} target="_blank" rel="noreferrer">投稿</a>}</div></td>
            <td className="small">{p.theme}<div className="muted">{p.hook}</div></td><td className="small">{p.format}</td><td className="small">{p.public_reactions}</td><td className="small">{p.why_it_works}</td></tr>)}</tbody></table>
          : <Empty>記録はありません</Empty>}
      </Card>
    </>
  );
}
