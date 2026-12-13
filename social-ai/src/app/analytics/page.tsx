import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { loadBrand } from "@/lib/brand";
import { AGENTS } from "@/lib/agents/registry";
import { Card, PageHeader, Empty, usd } from "@/components/ui";

export default async function Analytics() {
  const ctx = await getCtx();
  const { brand } = await loadBrand(ctx.orgId);
  const insights = await q<any>("select count(*)::int n from public.instagram_insights where org_id=$1", [ctx.orgId]);
  const reports = await q<any>("select * from public.analytics_reports where org_id=$1 order by created_at desc limit 5", [ctx.orgId]);
  const byCat = await q<any>(`select category, count(*)::int made, count(*) filter (where status in ('approved','scheduled','published'))::int approved,
     count(*) filter (where status in ('needs_revision','rejected'))::int revised from public.content_posts where org_id=$1 group by category`, [ctx.orgId]);
  const approvalStats = await q<any>(`select action, count(*)::int n from public.content_approvals where org_id=$1 and action <> 'requested' group by action`, [ctx.orgId]);
  const cost = await q<any>(`select to_char(date_trunc('month', started_at), 'YYYY-MM') m, agent_key, coalesce(sum(cost_usd),0) c, count(*)::int n
     from public.agent_runs where org_id=$1 group by 1,2 order by 1 desc, 3 desc`, [ctx.orgId]);
  const total = byCat.reduce((a, b) => a + b.made, 0) || 1;
  return (
    <>
      <PageHeader title="分析レポート" sub="Instagram のインサイト（リーチ・保存・シェア・プロフィールアクセス・フォロワー推移）は Phase 3 で取得します。" />
      <div className="flash flash-err">Instagram 未接続のため、投稿の成果データ（{insights[0].n}件）はありません。下は制作・承認・費用の実績のみです。成果データを推測で表示することはしません。</div>
      <div className="grid g2">
        <Card title="カテゴリ別の制作実績（目標比率との比較）">
          {byCat.length ? <table><thead><tr><th>カテゴリ</th><th>制作</th><th>比率 / 目標</th><th>承認</th><th>差し戻し等</th></tr></thead><tbody>
            {brand.category_mix.map((c) => { const r = byCat.find((x) => x.category === c.key) ?? { made: 0, approved: 0, revised: 0 };
              return <tr key={c.key}><td>{c.label}</td><td>{r.made}</td><td>{Math.round((r.made / total) * 100)}% / {c.ratio}%</td><td>{r.approved}</td><td>{r.revised}</td></tr>; })}
          </tbody></table> : <Empty>まだ制作実績がありません</Empty>}
        </Card>
        <Card title="承認の判断">
          {approvalStats.length ? <table><tbody>{approvalStats.map((a) => <tr key={a.action}><td>{{ approved: "承認", rejected: "却下", revision_requested: "差し戻し" }[a.action as string]}</td><td>{a.n}</td></tr>)}</tbody></table> : <Empty>まだありません</Empty>}
          <p className="small muted">差し戻し率が高いカテゴリは、ブランド設定のトーン規則やテーマ帳の見直し候補です。</p>
        </Card>
      </div>
      <Card title="API 費用（概算・月別・エージェント別）">
        {cost.length ? <table><thead><tr><th>月</th><th>エージェント</th><th>実行数</th><th>費用</th></tr></thead><tbody>
          {cost.map((c, i) => <tr key={i}><td>{c.m}</td><td>{AGENTS.find((a) => a.key === c.agent_key)?.name ?? c.agent_key}</td><td>{c.n}</td><td>{usd(c.c)}</td></tr>)}</tbody></table> : <Empty>実行履歴がありません</Empty>}
      </Card>
      <Card title="週次・月次レポート">{reports.length ? reports.map((r) => <div key={r.id}>{r.period_start} 〜 {r.period_end}</div>) : <Empty>Phase 3（インサイト取得後）に自動作成されます</Empty>}</Card>
    </>
  );
}
