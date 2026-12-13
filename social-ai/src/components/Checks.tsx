import type { Finding } from "@/lib/agents/rules";

const KIND: Record<string, string> = { rule: "機械チェック", fact: "ファクトチェック（AI）", brand: "ブランドチェック（AI）" };
export function Checks({ checks, claude }: { checks: { kind: string; passed: boolean; score: number | null; findings: Finding[] }[]; claude: boolean }) {
  return (
    <div>
      {["rule", "fact", "brand"].map((k) => {
        const c = checks.find((x) => x.kind === k);
        return (
          <div key={k} style={{ marginBottom: 12 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong style={{ flex: "none" }}>{KIND[k]}</strong>
              <span style={{ flex: "none" }}>{c ? <span className={`badge ${c.passed ? "run-succeeded" : "run-failed"}`}>{c.passed ? "合格" : "不合格"}{c.score != null ? `・${c.score}点` : ""}</span>
                : <span className="badge run-skipped">{k !== "rule" && !claude ? "未実施（Claude未接続）" : "未実施"}</span>}</span>
            </div>
            {c && c.findings.length > 0 && <ul className="list-plain small" style={{ marginTop: 4 }}>
              {c.findings.map((f, i) => <li key={i}><span className={`sev-${f.severity}`}>{f.severity === "error" ? "要修正" : f.severity === "warning" ? "注意" : "参考"}</span> {f.field}: {f.issue}
                {f.excerpt && <span className="muted">「{f.excerpt}」</span>}{f.suggestion && <div className="muted">→ {f.suggestion}</div>}
                {f.source_url && <div><a href={f.source_url} target="_blank" rel="noreferrer">根拠</a></div>}</li>)}
            </ul>}
          </div>
        );
      })}
    </div>
  );
}
