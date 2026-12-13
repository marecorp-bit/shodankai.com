import Link from "next/link";
import { q, one } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { loadBrand, categoryLabel } from "@/lib/brand";
import { FORMAT_LABEL } from "@/lib/posts";
import { Card, PageHeader, Flash, Empty, StatusBadge, fmtDate, ymd } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { weeklyPlanningAction, addIdeaAction, produceAction, updateIdeaAction } from "../actions";

const pad = (n: number) => String(n).padStart(2, "0");

export default async function Planning({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const { brand } = await loadBrand(ctx.orgId);
  const now = new Date(Date.now() + 9 * 3600e3);
  const [y, m] = (sp.m ?? `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}`).split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const start = new Date(first); start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setUTCDate(start.getUTCDate() + i); return d; });
  const ideas = await q<any>(`select i.*, p.id post_id, p.status post_status from public.content_ideas i
     left join lateral (select id, status from public.content_posts p where p.idea_id=i.id order by created_at desc limit 1) p on true
     where i.org_id=$1 and (i.planned_date between $2 and $3 or i.planned_date is null) order by i.planned_date nulls last, i.created_at`,
    [ctx.orgId, days[0].toISOString().slice(0, 10), days[41].toISOString().slice(0, 10)]);
  const strategy = await one<any>("select * from public.content_strategies where org_id=$1 order by created_at desc limit 1", [ctx.orgId]);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`, next = m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
  const today = now.toISOString().slice(0, 10);
  const open = ideas.filter((i) => i.status === "idea" && !i.post_id);
  const mixCount = brand.category_mix.map((c) => ({ ...c, n: ideas.filter((i) => i.category === c.key && i.status !== "dropped" && ymd(i.planned_date).startsWith(`${y}-${pad(m)}`)).length }));

  return (
    <>
      <PageHeader title="投稿企画" sub="週次ワークフロー（競合→トレンド→戦略→企画）で翌週の企画を作ります。品質優先で週3〜5本。">
        <form action={weeklyPlanningAction}><input type="hidden" name="back" value="/planning" />
          <SubmitButton className="btn btn-teal" pending="週次ワークフロー実行中…">翌週の企画を作成</SubmitButton></form>
      </PageHeader>
      <Flash sp={sp} />
      <div className="split">
        <Card title={`${y}年${m}月`} right={<div className="row" style={{ flex: "none" }}><Link className="btn btn-ghost btn-sm" href={`/planning?m=${prev}`}>←</Link><Link className="btn btn-ghost btn-sm" href={`/planning?m=${next}`}>→</Link></div>}>
          <div className="cal">
            {["月", "火", "水", "木", "金", "土", "日"].map((d) => <div key={d} className="dow">{d}</div>)}
            {days.map((d) => {
              const key = d.toISOString().slice(0, 10);
              const items = ideas.filter((i) => ymd(i.planned_date) === key && i.status !== "dropped");
              return <div key={key} className={`day ${d.getUTCMonth() !== m - 1 ? "out" : ""} ${key === today ? "today" : ""}`}>
                <div className="num">{d.getUTCDate()}</div>
                {items.map((i) => <Link key={i.id} href={i.post_id ? `/content/${i.post_id}` : `#idea-${i.id}`} className={`chip cat-${i.category}`} title={`${categoryLabel(brand, i.category)}: ${i.title}`}>{i.title}</Link>)}
              </div>;
            })}
          </div>
          <div className="row small" style={{ marginTop: 10, gap: 14 }}>{brand.category_mix.map((c) => <span key={c.key} className={`chip cat-${c.key}`} style={{ flex: "none", display: "inline-block" }}>{c.label}</span>)}</div>
        </Card>
        <div>
          <Card title="今週の戦略">{strategy ? <>
            <p className="small muted">{fmtDate(strategy.period_start)}〜{fmtDate(strategy.period_end)} ／ 週{strategy.posts_per_week}本</p><p>{strategy.summary}</p>
            {strategy.kpis?.length > 0 && <p className="small"><strong>KPI:</strong> {strategy.kpis.join(" / ")}</p>}</> : <Empty>未作成</Empty>}</Card>
          <Card title="カテゴリ配分（今月の企画数 / 目標比率）">
            {mixCount.map((c) => { const total = mixCount.reduce((a, b) => a + b.n, 0) || 1; return <div key={c.key} style={{ marginBottom: 8 }}>
              <div className="row small" style={{ justifyContent: "space-between" }}><span style={{ flex: "none" }}>{c.label}</span><span className="muted" style={{ flex: "none" }}>{c.n}本（{Math.round((c.n / total) * 100)}% / 目標{c.ratio}%）</span></div>
              <div className="bar"><span style={{ width: `${Math.min(100, (c.n / total) * 100)}%` }} /></div></div>; })}
          </Card>
        </div>
      </div>
      <Card title={`未制作の企画（${open.length}）`}>
        {open.length ? <table><thead><tr><th>予定日</th><th>企画</th><th>カテゴリ / 形式</th><th style={{ width: 300 }}>制作</th></tr></thead><tbody>
          {open.map((i) => <tr key={i.id} id={`idea-${i.id}`}>
            <td className="small">{fmtDate(i.planned_date)}</td>
            <td><strong>{i.title}</strong><div className="small muted">{i.angle}</div>
              <details><summary className="small">編集</summary><form action={updateIdeaAction}><input type="hidden" name="id" value={i.id} />
                <label>タイトル</label><input name="title" defaultValue={i.title} /><label>切り口</label><textarea name="angle" defaultValue={i.angle ?? ""} />
                <div className="row"><div><label>予定日</label><input type="date" name="planned_date" defaultValue={ymd(i.planned_date)} /></div>
                  <div><label>形式</label><select name="format" defaultValue={i.format}>{Object.entries(FORMAT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
                  <div><label>状態</label><select name="status" defaultValue={i.status}><option value="idea">企画</option><option value="dropped">見送り</option></select></div></div>
                <div style={{ marginTop: 8 }}><SubmitButton className="btn btn-ghost btn-sm">更新</SubmitButton></div></form></details></td>
            <td className="small">{categoryLabel(brand, i.category)}<div className="muted">{FORMAT_LABEL[i.format]}</div></td>
            <td><form action={produceAction}><input type="hidden" name="idea_id" value={i.id} />
              <input name="instruction" placeholder="制作への指示（任意）" style={{ marginBottom: 6 }} />
              <SubmitButton className="btn btn-sm" pending="制作中…（文章→画像→チェック）">文章・画像を制作</SubmitButton></form></td>
          </tr>)}</tbody></table> : <Empty>未制作の企画はありません</Empty>}
      </Card>
      <Card title="企画を手動で追加">
        <form action={addIdeaAction}>
          <div className="row"><div style={{ flex: 2 }}><label>タイトル *</label><input name="title" required /></div>
            <div><label>カテゴリ</label><select name="category">{brand.category_mix.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></div>
            <div><label>形式</label><select name="format">{Object.entries(FORMAT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label>予定日</label><input type="date" name="planned_date" /></div></div>
          <label>切り口・伝えたいこと</label><textarea name="angle" />
          <label>届けたい相手</label><input name="target" placeholder="例: 水産加工会社の経営者" />
          <div style={{ marginTop: 10 }}><SubmitButton>追加</SubmitButton></div>
        </form>
      </Card>
      {ideas.some((i) => i.post_id) && <Card title="制作済みの企画">
        <table><tbody>{ideas.filter((i) => i.post_id).map((i) => <tr key={i.id}><td className="small" style={{ width: 100 }}>{fmtDate(i.planned_date)}</td><td><Link href={`/content/${i.post_id}`}>{i.title}</Link></td><td style={{ width: 110 }}><StatusBadge status={i.post_status} /></td></tr>)}</tbody></table>
      </Card>}
    </>
  );
}
