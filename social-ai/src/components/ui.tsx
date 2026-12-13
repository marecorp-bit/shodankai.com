import Link from "next/link";
import { STATUS_LABEL } from "@/lib/posts";

export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const msg = typeof sp.msg === "string" ? sp.msg : null;
  const err = typeof sp.err === "string" ? sp.err : null;
  if (!msg && !err) return null;
  return <div className={`flash ${err ? "flash-err" : "flash-ok"}`}>{err ?? msg}</div>;
}

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <header className="page-header">
      <div><h1>{title}</h1>{sub && <p className="sub">{sub}</p>}</div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge st-${status}`}>{STATUS_LABEL[status] ?? status}</span>;
}

const RUN_LABEL: Record<string, string> = { succeeded: "成功", failed: "失敗", skipped: "未実行", running: "実行中", queued: "待機" };
const MODE_LABEL: Record<string, string> = { live: "AI", rule: "ルール", offline: "未接続" };
export function RunBadge({ status, mode }: { status: string; mode?: string }) {
  return <span className={`badge run-${status}`}>{RUN_LABEL[status] ?? status}{mode && status !== "failed" ? `・${MODE_LABEL[mode] ?? mode}` : ""}</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Card({ title, children, right, id }: { title?: string; children: React.ReactNode; right?: React.ReactNode; id?: string }) {
  return (
    <section className="card" id={id}>
      {title && <div className="card-head"><h2>{title}</h2>{right}</div>}
      {children}
    </section>
  );
}

export function Stat({ label, value, href, note }: { label: string; value: React.ReactNode; href?: string; note?: string }) {
  const inner = <><div className="stat-label">{label}</div><div className="stat-value">{value}</div>{note && <div className="stat-note">{note}</div>}</>;
  return href ? <Link href={href} className="stat">{inner}</Link> : <div className="stat">{inner}</div>;
}

export const fmtDate = (d: string | Date | null | undefined, time = false) => {
  if (!d) return "-";
  const x = new Date(d);
  return x.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", ...(time ? { hour: "2-digit", minute: "2-digit" } : {}) });
};
export const usd = (v: string | number | null | undefined) => (v == null ? "-" : `$${Number(v).toFixed(3)}`);
export const ymd = (d: unknown) => (d == null ? "" : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
