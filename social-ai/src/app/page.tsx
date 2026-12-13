import Link from "next/link";
import { q, one } from "@/lib/db";
import { getCtx, integrations } from "@/lib/context";
import { AGENTS } from "@/lib/agents/registry";
import { Card, Flash, PageHeader, Stat, StatusBadge, RunBadge, Empty, fmtDate, usd } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { weeklyPlanningAction, markNotificationsReadAction } from "./actions";

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const stats = await one<any>(`select
      (select count(*)::int from public.content_posts where org_id=$1 and created_at >= date_trunc('month', now())) made,
      (select count(*)::int from public.content_posts where org_id=$1 and status='published' and updated_at >= date_trunc('month', now())) published,
      (select count(*)::int from public.content_posts where org_id=$1 and status='pending_approval') pending,
      (select count(*)::int from public.content_posts where org_id=$1 and status='needs_revision') revision,
      (select count(*)::int from public.content_ideas where org_id=$1 and status='idea' and planned_date >= current_date) upcoming,
      (select coalesce(sum(cost_usd),0) from public.agent_runs where org_id=$1 and started_at >= date_trunc('month', now())) cost,
      (select value from public.system_settings where org_id=$1 and key='monthly_budget_usd') budget`, [ctx.orgId]);
  const upcoming = await q<any>(`select i.*, p.id post_id, p.status post_status from public.content_ideas i
      left join lateral (select id, status from public.content_posts p where p.idea_id=i.id order by created_at desc limit 1) p on true
      where i.org_id=$1 and i.planned_date >= current_date - 1 and i.status <> 'dropped' order by i.planned_date limit 8`, [ctx.orgId]);
  const pending = await q<any>("select id, title, updated_at from public.content_posts where org_id=$1 and status='pending_approval' order by updated_at limit 5", [ctx.orgId]);
  const lastRuns = await q<any>(`select distinct on (agent_key) agent_key, status, mode, started_at, error from public.agent_runs
      where org_id=$1 order by agent_key, started_at desc`, [ctx.orgId]);
  const notes = await q<any>("select * from public.notifications where org_id=$1 order by created_at desc limit 6", [ctx.orgId]);
  const strategy = await one<any>("select * from public.content_strategies where org_id=$1 order by created_at desc limit 1", [ctx.orgId]);
  const ints = await integrations();

  return (
    <>
      <PageHeader title="ダッシュボード" sub="担当者は重要な判断と承認に集中し、日々の調査・企画・制作はエージェントが進めます。">
        <form action={weeklyPlanningAction}><input type="hidden" name="back" value="/" />
          <SubmitButton className="btn btn-teal" pending="週次ワークフロー実行中…">週次ワークフローを実行</SubmitButton></form>
      </PageHeader>
      <Flash sp={sp} />
      <div className="grid g4" style={{ marginBottom: 18 }}>
        <Stat label="今月の制作数" value={stats.made} note={`公開済み ${stats.published}（Instagram 未接続）`} href="/content" />
        <Stat label="承認待ち" value={stats.pending} note={stats.revision ? `要修正 ${stats.revision}` : "要修正 0"} href="/approvals" />
        <Stat label="今後の投稿予定" value={stats.upcoming} note="未制作の企画" href="/planning" />
        <Stat label="今月の API 費用（概算）" value={usd(stats.cost)} note={`上限 $${stats.budget ?? "-"}`} href="/agents" />
      </div>
      <div className="split">
        <div>
          <Card title="投稿予定" right={<Link href="/planning" className="small">カレンダー →</Link>}>
            {upcoming.length ? <table><tbody>{upcoming.map((i) => (
              <tr key={i.id}><td style={{ width: 96 }}>{fmtDate(i.planned_date)}</td>
                <td><span className={`chip cat-${i.category}`} style={{ display: "inline-block" }}>{i.title}</span></td>
                <td style={{ width: 100 }}>{i.post_id ? <Link href={`/content/${i.post_id}`}><StatusBadge status={i.post_status} /></Link> : <span className="badge">未制作</span>}</td></tr>
            ))}</tbody></table> : <Empty>予定された企画はありません。週次ワークフローを実行してください。</Empty>}
          </Card>
          <Card title="承認待ち" right={<Link href="/approvals" className="small">承認管理 →</Link>}>
            {pending.length ? <ul className="list-plain">{pending.map((p) => <li key={p.id}><Link href={`/content/${p.id}`}>{p.title}</Link> <span className="muted small">{fmtDate(p.updated_at, true)}</span></li>)}</ul>
              : <Empty>承認待ちはありません</Empty>}
          </Card>
          <Card title="最新の戦略・改善提案">
            {strategy ? <>
              <p className="small muted">{fmtDate(strategy.period_start)} 〜 {fmtDate(strategy.period_end)} ／ 週{strategy.posts_per_week}本</p>
              <p>{strategy.summary}</p>
              {strategy.insights?.length > 0 && <ul className="list-plain">{strategy.insights.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>}
            </> : <Empty>まだ戦略がありません</Empty>}
          </Card>
        </div>
        <div>
          <Card title="エージェント稼働状況" right={<Link href="/agents" className="small">一覧 →</Link>}>
            <table><tbody>{AGENTS.map((a) => {
              const r = lastRuns.find((x) => x.agent_key === a.key);
              return <tr key={a.key}><td style={{ width: 22 }} className="muted">{a.letter}</td><td><Link href={`/agents/${a.key}`}>{a.name}</Link>
                {a.phase > 1 && <span className="muted small"> （Phase {a.phase}）</span>}</td>
                <td style={{ width: 120 }}>{r ? <RunBadge status={r.status} mode={r.mode} /> : <span className="muted small">未実行</span>}</td></tr>;
            })}</tbody></table>
          </Card>
          <Card title="外部サービス接続">
            <table><tbody>{ints.map((i) => <tr key={i.key}><td>{i.name}</td><td><span className={`badge ${i.connected ? "run-succeeded" : "run-skipped"}`}>{i.connected ? "接続" : "未接続"}</span></td><td className="small muted">{i.detail}</td></tr>)}</tbody></table>
          </Card>
          <Card title="通知" right={<form action={markNotificationsReadAction}><SubmitButton className="btn btn-ghost btn-sm">すべて既読</SubmitButton></form>}>
            {notes.length ? <ul className="list-plain">{notes.map((n) => <li key={n.id} style={{ opacity: n.read_at ? .55 : 1 }}>
              {n.link ? <Link href={n.link}>{n.title}</Link> : n.title} <span className="muted small">{fmtDate(n.created_at, true)}</span>
              {n.body && <div className="small muted">{n.body}</div>}</li>)}</ul> : <Empty>通知はありません</Empty>}
          </Card>
        </div>
      </div>
    </>
  );
}
