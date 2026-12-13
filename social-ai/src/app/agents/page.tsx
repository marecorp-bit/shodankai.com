import Link from "next/link";
import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { AGENTS } from "@/lib/agents/registry";
import { Card, PageHeader, fmtDate, usd, Flash } from "@/components/ui";
import { RunTable } from "@/components/RunTable";

export default async function Agents({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const agents = await q<any>("select * from public.agents where org_id=$1", [ctx.orgId]);
  const stats = await q<any>(`select agent_key, count(*)::int runs, count(*) filter (where status='failed')::int failed,
      count(*) filter (where status='skipped')::int skipped, coalesce(sum(cost_usd),0) cost, max(started_at) last
      from public.agent_runs where org_id=$1 and started_at > now() - interval '30 days' group by agent_key`, [ctx.orgId]);
  const recent = await q<any>("select * from public.agent_runs where org_id=$1 order by started_at desc limit 30", [ctx.orgId]);
  return (
    <>
      <PageHeader title="AIエージェント管理" sub="統括エージェントが各専門エージェントを順に動かします。すべての実行は入力・出力・エラー・費用とともに記録されます。" />
      <Flash sp={sp} />
      <Card>
        <table>
          <thead><tr><th></th><th>エージェント</th><th>役割</th><th>状態</th><th>30日の実行</th><th>失敗/未実行</th><th>費用</th><th>最終実行</th></tr></thead>
          <tbody>{AGENTS.map((a) => {
            const db = agents.find((x) => x.key === a.key); const s = stats.find((x) => x.agent_key === a.key);
            return <tr key={a.key}>
              <td className="muted">{a.letter}</td>
              <td><Link href={`/agents/${a.key}`}><strong>{a.name}</strong></Link></td>
              <td className="small">{a.role}</td>
              <td>{a.phase > 1 ? <span className="badge">Phase {a.phase}</span> : db?.enabled ? <span className="badge run-succeeded">有効</span> : <span className="badge run-skipped">無効</span>}</td>
              <td>{s?.runs ?? 0}</td><td>{s ? `${s.failed} / ${s.skipped}` : "-"}</td><td>{usd(s?.cost)}</td><td className="small">{fmtDate(s?.last, true)}</td>
            </tr>;
          })}</tbody>
        </table>
      </Card>
      <Card title="実行履歴（最新30件）">
        <RunTable runs={recent} />
      </Card>
    </>
  );
}
