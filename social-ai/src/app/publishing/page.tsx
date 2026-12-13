import Link from "next/link";
import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { Card, PageHeader, Flash, Empty, fmtDate } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { scheduleAction, cancelScheduleAction } from "../actions";

export default async function Publishing({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const approved = await q<any>(`select p.*, i.planned_date from public.content_posts p left join public.content_ideas i on i.id=p.idea_id
     where p.org_id=$1 and p.status='approved' order by i.planned_date nulls last`, [ctx.orgId]);
  const schedules = await q<any>(`select s.*, p.title from public.publishing_schedules s join public.content_posts p on p.id=s.post_id
     where s.org_id=$1 order by s.scheduled_at desc limit 50`, [ctx.orgId]);
  const logs = await q<any>("select * from public.publishing_logs where org_id=$1 order by created_at desc limit 30", [ctx.orgId]);
  const ig = (await q<any>("select * from public.instagram_accounts where org_id=$1", [ctx.orgId]))[0];
  return (
    <>
      <PageHeader title="投稿管理" sub="承認済みの投稿を予約します。公開処理（Meta API）は Phase 2 で接続します。" />
      <Flash sp={sp} />
      <div className="flash flash-err">Instagram アカウント: <strong>{ig?.connection_status === "connected" ? `接続済み @${ig.username}` : "未接続"}</strong>。
        現在は予約を記録するだけで、予約時刻になっても投稿は公開されません。接続には Instagram プロアカウント・Meta アプリ・App Review が必要です（docs/DESIGN.md 参照）。</div>
      <Card title={`予約可能（承認済み ${approved.length}）`}>
        {approved.length ? <table><thead><tr><th>投稿</th><th>企画の予定日</th><th style={{ width: 340 }}>予約日時（日本時間）</th></tr></thead><tbody>
          {approved.map((p) => <tr key={p.id}><td><Link href={`/content/${p.id}`}>{p.title}</Link> <span className="muted small">v{p.version}</span></td><td className="small">{fmtDate(p.planned_date)}</td>
            <td><form action={scheduleAction} className="row"><input type="hidden" name="id" value={p.id} />
              <input type="datetime-local" name="at" required defaultValue={p.planned_date ? `${new Date(p.planned_date).toISOString().slice(0, 10)}T19:00` : ""} />
              <span style={{ flex: "none" }}><SubmitButton className="btn btn-sm">予約</SubmitButton></span></form></td></tr>)}</tbody></table>
          : <Empty>承認済みの投稿はありません</Empty>}
      </Card>
      <Card title="予約・公開履歴">
        {schedules.length ? <table><thead><tr><th>予約日時</th><th>投稿</th><th>状態</th><th>試行</th><th></th></tr></thead><tbody>
          {schedules.map((s) => <tr key={s.id}><td className="small">{fmtDate(s.scheduled_at, true)}</td><td><Link href={`/content/${s.post_id}`}>{s.title}</Link></td>
            <td><span className={`badge st-${s.status === "scheduled" ? "scheduled" : s.status === "published" ? "published" : "failed"}`}>{{ scheduled: "予約中", publishing: "公開処理中", published: "公開済み", failed: "失敗", canceled: "取消" }[s.status as string]}</span></td>
            <td className="small">{s.attempts}/{s.max_attempts}</td>
            <td>{s.status === "scheduled" && <form action={cancelScheduleAction}><input type="hidden" name="id" value={s.id} /><SubmitButton className="btn btn-danger btn-sm" confirm="予約を取り消しますか？">取消</SubmitButton></form>}</td></tr>)}</tbody></table>
          : <Empty>予約はありません</Empty>}
      </Card>
      <Card title="ログ・エラー">
        {logs.length ? <table><tbody>{logs.map((l) => <tr key={l.id}><td className="small" style={{ width: 140 }}>{fmtDate(l.created_at, true)}</td>
          <td><span className={`sev-${l.level === "error" ? "error" : l.level === "warn" ? "warning" : "info"}`}>{l.level}</span></td><td className="small">{l.message}</td></tr>)}</tbody></table> : <Empty>ログはありません</Empty>}
      </Card>
    </>
  );
}
