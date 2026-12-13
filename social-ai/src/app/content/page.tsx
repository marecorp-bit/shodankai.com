import Link from "next/link";
import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { loadBrand, categoryLabel } from "@/lib/brand";
import { FORMAT_LABEL, STATUS_LABEL } from "@/lib/posts";
import { Card, PageHeader, Flash, Empty, StatusBadge, fmtDate } from "@/components/ui";

export default async function ContentList({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const { brand } = await loadBrand(ctx.orgId);
  const status = sp.status && STATUS_LABEL[sp.status] ? sp.status : null;
  const posts = await q<any>(`select p.*, (select id from public.content_assets a where a.post_id=p.id and a.kind='slide' and a.is_current order by position limit 1) cover
     from public.content_posts p where p.org_id=$1 ${status ? "and p.status=$2" : ""} order by p.updated_at desc limit 100`, status ? [ctx.orgId, status] : [ctx.orgId]);
  return (
    <>
      <PageHeader title="コンテンツ制作" sub="生成した投稿案の確認・修正・再生成。すべての版は履歴として保存されます。" />
      <Flash sp={sp} />
      <div className="tabs">
        <Link href="/content" className={`btn btn-sm ${status ? "btn-ghost" : ""}`}>すべて</Link>
        {Object.entries(STATUS_LABEL).map(([k, v]) => <Link key={k} href={`/content?status=${k}`} className={`btn btn-sm ${status === k ? "" : "btn-ghost"}`}>{v}</Link>)}
      </div>
      <Card>
        {posts.length ? <table><thead><tr><th style={{ width: 88 }}></th><th>投稿</th><th>カテゴリ / 形式</th><th>状態</th><th>版</th><th>更新</th></tr></thead><tbody>
          {posts.map((p) => <tr key={p.id}>
            <td>{p.cover ? <img src={`/api/render/${p.cover}`} alt="" width={72} height={90} style={{ borderRadius: 6, border: "1px solid var(--line)" }} /> : null}</td>
            <td><Link href={`/content/${p.id}`}><strong>{p.title}</strong></Link><div className="small muted">{p.hook}</div>
              {p.generated_mode === "offline" && <span className="badge run-skipped">下書き枠（AI未接続）</span>}</td>
            <td className="small">{categoryLabel(brand, p.category)}<div className="muted">{FORMAT_LABEL[p.format] ?? p.format}</div></td>
            <td><StatusBadge status={p.status} /></td><td>v{p.version}</td><td className="small">{fmtDate(p.updated_at, true)}</td></tr>)}
        </tbody></table> : <Empty>投稿案はまだありません。投稿企画から制作してください。</Empty>}
      </Card>
    </>
  );
}
