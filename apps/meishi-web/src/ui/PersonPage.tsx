import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { deletePerson } from '../db/store';
import { pipeline } from '../scan/pipeline';
import { navigate, back } from './router';
import { Header, Section, StoredImg, ImageViewer, Icon, fmtDate } from './components';

const telHref = (s: string) => 'tel:' + s.replace(/[^\d+]/g, '');
const webHref = (s: string) => (/^https?:\/\//i.test(s) ? s : 'https://' + s);
const mapHref = (s: string) => 'https://maps.apple.com/?q=' + encodeURIComponent(s);

/** 名刺詳細 */
export default function PersonPage({ id }: { id: string }) {
  const p = useLiveQuery(() => db.people.get(id), [id]);
  const scans = useLiveQuery(() => db.scans.where('personId').equals(id).toArray(), [id], []);
  const company = useLiveQuery(async () => (p?.companyId ? db.companies.get(p.companyId) : undefined), [p?.companyId]);
  const industry = useLiveQuery(async () => (company?.industryId ? db.industries.get(company.industryId) : undefined), [company?.industryId]);
  const tags = useLiveQuery(async () => (p ? (await db.tags.bulkGet(p.tagIds)).filter(Boolean) : []), [p?.tagIds.join()], []);
  const history = useLiveQuery(() => db.history.where('personId').equals(id).reverse().sortBy('date'), [id], []);
  const [viewer, setViewer] = useState<string | null>(null);
  const [tab, setTab] = useState<'info' | 'ocr' | 'history'>('info');

  if (p === undefined) return <Header title="" />;
  if (!p) return <><Header title="" /><div className="empty">この名刺は削除されました</div></>;

  const sorted = [...scans].sort((a, b) => (a.side === b.side ? a.createdAt - b.createdAt : a.side === 'front' ? -1 : 1));
  const action = (label: string, value: string, icon: string, href?: string) => (
    <a key={label + value} className="row tap" href={href} target={href?.startsWith('http') ? '_blank' : undefined} rel="noreferrer" style={{ textDecoration: 'none', color: 'inherit' }}>
      <div className="grow"><div className="label">{label}</div><div className="value">{value}</div></div>
      {href && <span style={{ color: 'var(--navy)' }}><Icon name={icon} size={24} /></span>}
    </a>
  );
  const fullAddress = [p.postalCode ? `〒${p.postalCode}` : '', p.address].filter(Boolean).join(' ');

  async function remove() {
    if (!confirm('この名刺を削除しますか？画像も削除され、元に戻せません。')) return;
    await deletePerson(p!.id);
    back();
  }

  return (
    <>
      <Header title={p.name || '名刺'} right={<button className="navbtn right" onClick={() => navigate(`/person/${id}/edit`)}>編集</button>} />
      <section className="section">
        {p.nameKana ? <div className="muted small">{p.nameKana}</div>
          : p.nameKanaEstimate ? <div className="warn small">{p.nameKanaEstimate}（推定・未確認）</div> : null}
        <div style={{ fontSize: 28, fontWeight: 700 }}>{p.name || '（氏名未登録）'}</div>
        {(company?.name || p.companyName) && <div style={{ fontSize: 17, color: 'var(--navy)', fontWeight: 600 }}>{company?.name ?? p.companyName}</div>}
        <div className="muted">{[p.department, p.title].filter(Boolean).join('　')}</div>
      </section>
      <section className="section">
        <div className="thumbs">
          {sorted.map((s) => (
            <div key={s.id}>
              <StoredImg id={s.processedImageId || s.originalImageId} onClick={() => setViewer(s.processedImageId || s.originalImageId)} />
              <div className="small muted">{s.side === 'front' ? '表面' : '裏面'}{s.processed ? '' : '（処理中）'}</div>
            </div>
          ))}
        </div>
      </section>
      {p.status !== 'registered' && (
        <div className="banner" onClick={() => navigate(`/person/${id}/review`)}>この名刺は「{p.status === 'processing' ? '処理中' : '要確認'}」です。タップして確認・登録してください。</div>
      )}
      {p.status === 'registered' && !p.verified && p.issues.length > 0 && (
        <Section title="確認をおすすめする項目">
          {p.issues.map((i, k) => <div key={k} className={`issue ${i.severity === 'error' ? 'err' : 'warn'}`}>⚠︎ {i.message}</div>)}
          <button className="row" onClick={() => db.people.update(id, { verified: true })}><span style={{ color: 'var(--navy)' }}>内容を確認済みにする</span></button>
        </Section>
      )}

      <section className="section">
        <div className="btn-row">
          {(['info', 'ocr', 'history'] as const).map((t) => (
            <button key={t} className={`btn small ${tab === t ? '' : 'secondary'}`} onClick={() => setTab(t)}>
              {t === 'info' ? '情報' : t === 'ocr' ? 'OCR結果' : `修正履歴(${history.length})`}
            </button>
          ))}
        </div>
      </section>

      {tab === 'info' && (
        <>
          <Section title="連絡先">
            {p.mobiles.map((m) => action('携帯電話', m, 'mobile', telHref(m)))}
            {p.phones.map((m) => action('固定電話', m, 'phone', telHref(m)))}
            {p.faxes.map((m) => action('FAX', m, 'phone'))}
            {p.emails.map((m) => action('メール', m, 'mail', 'mailto:' + m))}
            {fullAddress && action('住所', fullAddress, 'map', mapHref(p.address || p.postalCode))}
            {p.websites.map((m) => action('Web', m, 'web', webHref(m)))}
            {!p.mobiles.length && !p.phones.length && !p.emails.length && !fullAddress && !p.websites.length && <div className="row muted">連絡先の記載はありません</div>}
          </Section>
          <Section title="会社">
            {company ? (
              <button className="row" onClick={() => navigate(`/company/${company.id}`)}>
                <div className="grow"><div className="label">会社</div><div className="value">{company.name}</div></div><span className="chev">›</span>
              </button>
            ) : <div className="row muted">会社未登録</div>}
            <div className="row"><div className="grow"><div className="label">業種</div><div className="value">{industry?.name ?? '未設定（会社の画面で設定）'}</div></div></div>
            {p.companyKana && <div className="row"><div className="grow"><div className="label">会社名ふりがな</div><div className="value">{p.companyKana}</div></div></div>}
          </Section>
          {(p.memo || tags.length > 0) && (
            <Section title="メモ・タグ">
              {p.memo && <div className="row" style={{ whiteSpace: 'pre-wrap' }}>{p.memo}</div>}
              {tags.length > 0 && <div className="row" style={{ color: 'var(--navy)' }}>{tags.map((t) => '#' + t!.name).join(' ')}</div>}
            </Section>
          )}
          {p.others.length > 0 && (
            <Section title="その他の記載">{p.others.map((o, i) => <div key={i} className="row small">{o}</div>)}</Section>
          )}
          <Section title="記録">
            <div className="row"><span className="grow muted">登録日</span>{fmtDate(p.createdAt)}</div>
            <div className="row"><span className="grow muted">更新日</span>{fmtDate(p.updatedAt)}</div>
          </Section>
        </>
      )}

      {tab === 'ocr' && (
        <>
          {sorted.map((s) => (
            <Section key={s.id} title={`${s.side === 'front' ? '表面' : '裏面'}（OCR 平均信頼度 ${Math.round(s.ocrConfidence * 100)}%）`}>
              {s.attemptSummary && <div className="row small" style={{ whiteSpace: 'pre-wrap' }}>{s.attemptSummary}</div>}
              <div className="row small" style={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}>{s.ocrText || '（文字なし）'}</div>
            </Section>
          ))}
          {p.issues.length > 0 && (
            <Section title="品質チェックの結果">
              {p.issues.map((i, k) => <div key={k} className="issue">{i.severity === 'error' ? '要確認' : '注意'}: {i.message}</div>)}
            </Section>
          )}
        </>
      )}

      {tab === 'history' && (
        <Section>
          {history.length === 0 && <div className="row muted">修正履歴はありません</div>}
          {history.map((h) => (
            <div key={h.id} className="row" style={{ display: 'block' }}>
              <div><b>{h.field}</b> <span className="muted small">{fmtDate(h.date)}・{h.source}</span></div>
              <div className="small">変更前: {h.oldValue || '（空）'}</div>
              <div className="small">変更後: {h.newValue || '（空）'}</div>
            </div>
          ))}
        </Section>
      )}

      <Section>
        <button className="row" onClick={() => navigate(`/scan?attach=${id}`)}><span style={{ color: 'var(--navy)' }}>裏面を撮影して追加</span></button>
        <button className="row" onClick={() => { void pipeline.reprocess(id); }}><span style={{ color: 'var(--navy)' }}>OCR をやり直す</span></button>
        <button className="row" onClick={remove}><span className="err">この名刺を削除</span></button>
      </Section>
      {viewer && <ImageViewer id={viewer} onClose={() => setViewer(null)} />}
    </>
  );
}
