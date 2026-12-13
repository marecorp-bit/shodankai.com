import Link from "next/link";
import { AGENTS } from "@/lib/agents/registry";
import { RunBadge, fmtDate, usd } from "./ui";

export function RunTable({ runs }: { runs: any[] }) {
  if (!runs.length) return <div className="empty">実行履歴はありません</div>;
  return (
    <table>
      <thead><tr><th>日時</th><th>エージェント</th><th>結果</th><th>指示・内容</th><th>トークン</th><th>費用</th></tr></thead>
      <tbody>{runs.map((r) => (
        <tr key={r.id}>
          <td className="small" style={{ whiteSpace: "nowrap" }}>{fmtDate(r.started_at, true)}</td>
          <td><Link href={`/agents/${r.agent_key}`}>{AGENTS.find((a) => a.key === r.agent_key)?.name ?? r.agent_key}</Link></td>
          <td><RunBadge status={r.status} mode={r.mode} /></td>
          <td className="small">{r.instruction ?? ""}{r.error && <div className="sev-error" style={{ fontWeight: 400 }}>{r.error}</div>}
            {r.output && <details><summary>出力</summary><pre className="mono pre" style={{ maxHeight: 240, overflow: "auto" }}>{JSON.stringify(r.output, null, 2)}</pre></details>}</td>
          <td className="small">{r.input_tokens ? `${r.input_tokens} / ${r.output_tokens}${r.web_searches ? ` ・検索${r.web_searches}` : ""}` : "-"}</td>
          <td className="small">{usd(r.cost_usd)}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}
