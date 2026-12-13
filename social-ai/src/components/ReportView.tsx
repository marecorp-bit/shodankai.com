import { q } from "@/lib/db";
import { fmtDate } from "./ui";

export async function ReportView({ report }: { report: any }) {
  const sources = await q<any>("select * from public.research_sources where report_id=$1 order by published_at desc nulls last", [report.id]);
  const b = report.body ?? {};
  const stale = (d: string | null) => d && (Date.now() - new Date(d).getTime()) / 86400000 > 90;
  return (
    <div style={{ borderBottom: "1px solid var(--line)", paddingBottom: 14, marginBottom: 14 }}>
      <div className="row" style={{ justifyContent: "space-between" }}><strong style={{ flex: "none" }}>{report.title}</strong><span className="muted small" style={{ flex: "none" }}>{fmtDate(report.created_at, true)}</span></div>
      <p>{report.summary}</p>
      {b.untapped_themes?.length > 0 && <><h3>競合が扱っていないテーマ</h3><ul className="list-plain">{b.untapped_themes.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>}
      {b.differentiation_proposals?.length > 0 && <><h3>差別化提案</h3><ul className="list-plain">{b.differentiation_proposals.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>}
      {b.common_patterns?.length > 0 && <><h3>競合に共通する傾向</h3><ul className="list-plain">{b.common_patterns.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>}
      {b.items?.length > 0 && <table style={{ marginTop: 8 }}><thead><tr><th>トピック</th><th>内容</th><th>MAREへの活かし方</th><th>出典</th></tr></thead><tbody>
        {b.items.map((it: any, i: number) => <tr key={i}><td className="small"><span className="badge">{it.topic}</span></td>
          <td className="small"><strong>{it.title}</strong><div>{it.summary}</div></td><td className="small">{it.angle_for_mare}</td>
          <td className="small">{it.url ? <a href={it.url} target="_blank" rel="noreferrer">{it.publisher || "リンク"}</a> : "出典なし"}
            <div className={stale(it.published_at) ? "sev-warning" : "muted"}>{it.published_at || "公開日不明"}{stale(it.published_at) ? "（90日以上前）" : ""}</div>
            {!it.verified && it.url && <div className="sev-warning">検索結果で未確認のURL</div>}</td></tr>)}
      </tbody></table>}
      {sources.length > 0 && <details style={{ marginTop: 8 }}><summary>出典一覧（{sources.length}）</summary><ul className="list-plain small">
        {sources.map((s) => <li key={s.id}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> <span className="muted">{s.publisher ?? ""} {s.published_at ? fmtDate(s.published_at) : "公開日不明"} ・取得 {fmtDate(s.retrieved_at)}{s.verified_in_search ? "" : " ・検索未確認"}</span></li>)}
      </ul></details>}
    </div>
  );
}
