import { notFound } from "next/navigation";
import { q, one } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { agentDef } from "@/lib/agents/registry";
import { Card, PageHeader, Flash } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { runAgentAction, toggleAgentAction } from "../../actions";
import { RunTable } from "@/components/RunTable";

export default async function AgentDetail({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string>> }) {
  const { key } = await params; const sp = await searchParams;
  const def = agentDef(key); if (!def) notFound();
  const ctx = await getCtx();
  const db = await one<any>("select * from public.agents where org_id=$1 and key=$2", [ctx.orgId, key]);
  const runs = await q<any>("select * from public.agent_runs where org_id=$1 and agent_key=$2 order by started_at desc limit 50", [ctx.orgId, key]);
  const errors = runs.filter((r) => r.status === "failed");
  return (
    <>
      <PageHeader title={`${def.letter}. ${def.name}`} sub={def.role}>
        {def.phase === 1 && <form action={toggleAgentAction}><input type="hidden" name="agent" value={key} />
          <SubmitButton className="btn btn-ghost">{db?.enabled ? "無効にする" : "有効にする"}</SubmitButton></form>}
      </PageHeader>
      <Flash sp={sp} />
      <div className="grid g2">
        <Card title="担当業務">
          <ul className="list-plain">{def.responsibilities.map((r) => <li key={r}>{r}</li>)}</ul>
          {def.phase > 1 && <p className="muted small">Phase {def.phase} で実装予定です。現在は実行されません。</p>}
        </Card>
        <Card title="個別の実行指示">
          {def.runnable ? (
            <form action={runAgentAction}>
              <input type="hidden" name="agent" value={key} />
              <label>追加の指示（任意）</label>
              <textarea name="instruction" placeholder="例: 水産加工業の人手不足に関する動向を重点的に" />
              <div style={{ marginTop: 10 }}><SubmitButton pending="実行中…（数分かかることがあります）">実行する</SubmitButton></div>
            </form>
          ) : <p className="muted small">このエージェントは統括エージェントのワークフロー（企画からの制作・チェック）の中で実行されます。</p>}
        </Card>
      </div>
      {errors.length > 0 && <Card title={`エラー履歴（${errors.length}件）`}><RunTable runs={errors} /></Card>}
      <Card title="実行履歴"><RunTable runs={runs} /></Card>
    </>
  );
}
