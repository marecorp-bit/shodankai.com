import { useEffect, useState, type ReactNode } from 'react';
import { db, type Person } from '../db/db';
import { back } from './router';

const ICONS: Record<string, ReactNode> = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  list: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2.2" /><path d="M5.8 16c.6-1.8 1.8-2.6 3.2-2.6s2.6.8 3.2 2.6M14 9h4M14 13h4" /></>,
  camera: <><path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3" /><rect x="7" y="8.5" width="10" height="7" rx="1" /></>,
  building: <><path d="M4 21V5l8-2v18M12 8l8 3v10M3 21h18" /><path d="M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  pause: <><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></>,
  play: <path d="M7 5l12 7-12 7z" />,
  photo: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="M21 16l-5-5-8 8" /></>,
  phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />,
  mobile: <><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>,
  map: <><path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></>,
  web: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>,
  chevron: <path d="M9 6l6 6-6 6" />,
  light: <path d="M9 2h6l-1 7h3l-7 13 1-9H8z" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  warn: <><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.01" /></>,
};

export function Icon({ name, size }: { name: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

export function Header({ title, large, left, right }: { title: string; large?: boolean; left?: ReactNode; right?: ReactNode }) {
  return (
    <header className="header">
      {large ? (
        <div className="header-row"><h1>{title}</h1>{right}</div>
      ) : (
        <div className="header-row">
          {left ?? <button className="navbtn" onClick={back}>‹ 戻る</button>}
          <h2>{title}</h2>
          <div style={{ minWidth: 60, textAlign: 'right' }}>{right}</div>
        </div>
      )}
    </header>
  );
}

export function Section({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      {title && <div className="section-title">{title}</div>}
      <div className="group">{children}</div>
      {footer && <div className="footer-note">{footer}</div>}
    </section>
  );
}

export function PersonRow({ p, onClick }: { p: Person; onClick: () => void }) {
  const contact = [p.mobiles[0] ?? p.phones[0], p.emails[0]].filter(Boolean).join('  ·  ');
  const hasWarning = !p.verified && p.issues.some((i) => i.severity === 'warning');
  return (
    <button className="row person-row" onClick={onClick}>
      <div className="grow">
        <div>
          <span className="name">{p.name || '（氏名未登録）'}</span>
          {p.title && <span className="title">{p.title}</span>}
          {hasWarning && <span className="warn small" title="確認をおすすめする項目あり"> ⚠︎</span>}
        </div>
        {(p.companyName || p.department) && <div className="company">{[p.companyName, p.department].filter(Boolean).join('　')}</div>}
        {contact && <div className="contact">{contact}</div>}
      </div>
    </button>
  );
}

/** 画像テーブルの画像を表示する */
export function StoredImg({ id, className, onClick }: { id: string; className?: string; onClick?: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    let alive = true;
    void db.images.get(id).then((img) => {
      if (img && alive) { u = URL.createObjectURL(img.blob); setUrl(u); }
    });
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
  }, [id]);
  return url ? <img src={url} className={className ?? 'thumb'} onClick={onClick} alt="名刺画像" /> : <div className={className ?? 'thumb'} />;
}

export function ImageViewer({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <div className="viewer" onClick={onClose}>
      <StoredImg id={id} className="" />
      <button onClick={onClose}>閉じる</button>
    </div>
  );
}

export function ListEditor({ title, values, onChange, type = 'text' }: { title: string; values: string[]; onChange: (v: string[]) => void; type?: string }) {
  return (
    <Section title={title}>
      {values.map((v, i) => (
        <div className="field inline" key={i}>
          <input type={type} value={v} autoCapitalize="off" autoCorrect="off" inputMode={type === 'tel' ? 'tel' : undefined}
            onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))} />
          <button className="iconbtn err" onClick={() => onChange(values.filter((_, j) => j !== i))} aria-label="削除">✕</button>
        </div>
      ))}
      <button className="row" onClick={() => onChange([...values, ''])}><span style={{ color: 'var(--navy)' }}>＋ {title}を追加</span></button>
    </Section>
  );
}

/** ファイルを共有（iPhone の共有シート）またはダウンロードする */
export async function shareOrDownload(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export const fmtDate = (ms: number) => new Date(ms).toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
