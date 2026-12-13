import Link from "next/link";
import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { claudeAvailable } from "@/lib/llm";
import { loadBrand, categoryLabel } from "@/lib/brand";
import { latestChecks } from "@/lib/agents/content";
import { Card, PageHeader, Flash, Empty, StatusBadge, fmtDate } from "@/components/ui";
import { Checks } from "@/components/Checks";
import { ApprovalForm } from "@/components/ApprovalForm";

export default async function Approvals({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const { brand } = await loadBrand(ctx.orgId);
  const pending = await q<any>("select * from public.content_posts where org_id=$1 and status='pending_approval' order by updated_at", [ctx.orgId]);
  const history = await q<any>(`select a.*, p.title from public.content_approvals a join public.content_posts p on p.id=a.post_id
     where a.org_id=$1 and a.action <> 'requested' order by a.created_at desc limit 20`, [ctx.orgId]);
  const items = await Promise.all(pending.map(async (p) => ({
    p, checks: await latestChecks(ctx, p.id, p.version),
    assets: await q<any>("select id, position from public.content_assets where org_id=$1 and post_id=$2 and is_current and kind='slide' order by position", [ctx.orgId, p.id]),
  })));
  return (
    <>
      <PageHeader title="承認管理" sub="人間の承認が完了した投稿だけが予約・公開の対象になります。承認後に内容が変わると承認は無効になります。" />
      <Flash sp={sp} />
      {items.length ? items.map(({ p, checks, assets }) => (
        <Card key={p.id} title={p.title} right={<span className="row" style={{ flex: "none" }}><StatusBadge status={p.status} /><Link href={`/content/${p.id}`} className="small">詳細・編集 →</Link></span>}>
          <p className="small muted">{categoryLabel(brand, p.category)} ・ v{p.version} ・ {fmtDate(p.updated_at, true)}</p>
          <div className="carousel">{assets.map((a) => <img key={a.id} src={`/api/render/${a.id}`} alt="" />)}</div>
          <div className="grid g2" style={{ marginTop: 12 }}>
            <div><h3>キャプション</h3><div className="pre small" style={{ maxHeight: 260, overflow: "auto" }}>{p.caption}</div><p className="small tags">{p.hashtags.join(" ")}</p>
              <h3>チェック結果</h3><Checks checks={checks} claude={claudeAvailable()} /></div>
            <div><h3>判断</h3><ApprovalForm postId={p.id} needsManual={["fact", "brand"].some((k) => !checks.find((c) => c.kind === k))} back="/approvals" /></div>
          </div>
        </Card>
      )) : <Card><Empty>承認待ちの投稿はありません</Empty></Card>}
      <Card title="判断の履歴">
        {history.length ? <table><thead><tr><th>日時</th><th>投稿</th><th>判断</th><th>コメント</th><th>担当</th></tr></thead><tbody>
          {history.map((h) => <tr key={h.id}><td className="small">{fmtDate(h.created_at, true)}</td><td><Link href={`/content/${h.post_id}`}>{h.title}</Link> <span className="muted small">v{h.post_version}</span></td>
            <td><span className={`badge ${h.action === "approved" ? "run-succeeded" : "run-failed"}`}>{h.action === "approved" ? "承認" : h.action === "rejected" ? "却下" : "差し戻し"}</span></td>
            <td className="small">{h.comment}</td><td className="small">{h.actor_name}</td></tr>)}</tbody></table> : <Empty>まだありません</Empty>}
      </Card>
    </>
  );
}
