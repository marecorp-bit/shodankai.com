// すべてのエージェント実行を agent_runs に記録する共通ラッパー
import "server-only";
import { q, one } from "../db";
import type { Ctx } from "../context";
import { LlmUnavailable, type Usage } from "../llm";

export type RunMode = "live" | "rule" | "offline";
export interface RunResult<T> { output: T; mode: RunMode; usage?: Usage }
export interface RunRecord<T> { runId: string; status: "succeeded" | "failed" | "skipped"; output?: T; error?: string; mode: RunMode }

export async function runAgent<T>(
  ctx: Ctx, agentKey: string,
  opts: { instruction?: string; input?: unknown; workflowRunId?: string; parentRunId?: string },
  fn: (runId: string) => Promise<RunResult<T>>,
): Promise<RunRecord<T>> {
  const agent = await one<{ enabled: boolean }>("select enabled from public.agents where org_id=$1 and key=$2", [ctx.orgId, agentKey]);
  const row = await one<{ id: string }>(
    `insert into public.agent_runs(org_id, agent_key, workflow_run_id, parent_run_id, status, instruction, input, triggered_by)
     values ($1,$2,$3,$4,'running',$5,$6::jsonb,$7) returning id`,
    [ctx.orgId, agentKey, opts.workflowRunId ?? null, opts.parentRunId ?? null, opts.instruction ?? null, JSON.stringify(opts.input ?? null), ctx.userId]);
  const runId = row!.id;
  if (agent && !agent.enabled) {
    await q("update public.agent_runs set status='skipped', error=$2, finished_at=now() where id=$1", [runId, "エージェントが無効化されています"]);
    return { runId, status: "skipped", mode: "offline", error: "エージェントが無効化されています" };
  }
  try {
    const r = await fn(runId);
    await q(
      `update public.agent_runs set status='succeeded', mode=$2, output=$3::jsonb, model=$4, input_tokens=$5, output_tokens=$6,
         web_searches=$7, cost_usd=$8, finished_at=now() where id=$1`,
      [runId, r.mode, JSON.stringify(r.output ?? null), r.usage?.model ?? null, r.usage?.inputTokens ?? null,
        r.usage?.outputTokens ?? null, r.usage?.webSearches ?? null, r.usage ? r.usage.costUsd.toFixed(4) : null]);
    return { runId, status: "succeeded", output: r.output, mode: r.mode };
  } catch (e) {
    const offline = e instanceof LlmUnavailable;
    const msg = e instanceof Error ? e.message : String(e);
    await q("update public.agent_runs set status=$2, mode=$3, error=$4, finished_at=now() where id=$1",
      [runId, offline ? "skipped" : "failed", offline ? "offline" : "live", msg]);
    if (!offline) {
      await q("insert into public.notifications(org_id, kind, title, body, link) values ($1,'error',$2,$3,$4)",
        [ctx.orgId, `エージェント実行エラー: ${agentKey}`, msg.slice(0, 500), `/agents/${agentKey}`]);
    }
    return { runId, status: offline ? "skipped" : "failed", error: msg, mode: offline ? "offline" : "live" };
  }
}

export const newWorkflowId = () => crypto.randomUUID();
