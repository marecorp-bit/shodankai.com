import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, uid, type Person } from '../db/db';
import { asCard, deletePerson, refreshDerived, relinkCompany, updateWithHistory, fingerprint, removeCompanyIfEmpty } from '../db/store';
import { mergeCards, type ParsedCard } from '../core/parser';
import { looseKey } from '../core/company';
import { findDuplicates } from '../core/duplicate';
import { pipeline } from '../scan/pipeline';
import { back, navigate } from './router';
import { Header, Section, ListEditor, StoredImg, ImageViewer } from './components';

/** 編集画面（要確認の名刺の確認・登録にも使う） */
export default function EditPage({ id, mode }: { id: string; mode: 'edit' | 'review' }) {
  const p = useLiveQuery(() => db.people.get(id), [id]);
  const scans = useLiveQuery(() => db.scans.where('personId').equals(id).toArray(), [id], []);
  const allTags = useLiveQuery(() => db.tags.orderBy('name').toArray(), [], []);
  const [draft, setDraft] = useState<ParsedCard | null>(null);
  const [memo, setMemo] = useState('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [newTag, setNewTag] = useState('');
  const [viewer, setViewer] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (p && !draft) { setDraft(asCard(p)); setMemo(p.memo); setTagIds(p.tagIds); }
  }, [p, draft]);

  if (!p || !draft) return <Header title="編集" />;
  const set = (patch: Partial<ParsedCard>) => setDraft({ ...draft, ...patch });
  const text = (label: string, key: keyof ParsedCard, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="field"><span>{label}</span><input value={draft[key] as string} onChange={(e) => set({ [key]: e.target.value })} {...extra} /></label>
  );

  async function addTag() {
    const name = newTag.trim();
    if (!name) return;
    const existing = await db.tags.where('name').equals(name).first();
    const tid = existing?.id ?? uid();
    if (!existing) await db.tags.add({ id: tid, name });
    if (!tagIds.includes(tid)) setTagIds([...tagIds, tid]);
    setNewTag('');
  }

  async function save() {
    setSaving(true);
    const person = (await db.people.get(id))!;
    await updateWithHistory(person, draft!, mode === 'review' ? '確認' : '編集');
    if (person.memo !== memo) {
      await db.history.add({ id: uid(), personId: id, date: Date.now(), field: 'メモ', oldValue: person.memo, newValue: memo, source: '編集' });
      person.memo = memo;
    }
    person.tagIds = tagIds;
    person.verified = true;
    if (mode === 'review') { person.status = 'registered'; person.duplicateCandidateIds = []; }
    await relinkCompany(person);
    await refreshDerived(person);
    await db.people.put(person);
    setSaving(false);
    back();
  }

  async function remove() {
    if (!confirm('この名刺を削除しますか？')) return;
    await deletePerson(id);
    navigate('/review');
  }

  const sorted = [...scans].sort((a, b) => (a.side === 'front' ? -1 : 1) - (b.side === 'front' ? -1 : 1));

  return (
    <>
      <Header title={mode === 'review' ? '確認して登録' : '編集'}
        left={<button className="navbtn" onClick={back}>キャンセル</button>}
        right={<button className="navbtn right" disabled={saving} onClick={save}>{mode === 'review' ? '登録' : '保存'}</button>} />
      {mode === 'review' && (
        <>
          <section className="section">
            <div className="thumbs">
              {sorted.map((s) => <div key={s.id}><StoredImg id={s.processedImageId || s.originalImageId} onClick={() => setViewer(s.processedImageId || s.originalImageId)} /></div>)}
            </div>
          </section>
          {p.issues.length > 0 && (
            <Section title="読み取り結果の確認ポイント">
              {p.issues.map((i, k) => <div key={k} className={`issue ${i.severity === 'error' ? 'err' : 'warn'}`}>⚠︎ {i.message}</div>)}
            </Section>
          )}
          {p.duplicateCandidateIds.length > 0 && <DuplicateSection person={p} draft={draft} memo={memo} tagIds={tagIds} />}
        </>
      )}
      <Section title="氏名">
        {text('氏名', 'name')}
        <label className="field"><span>ふりがな</span>
          <div className="inline">
            <input value={draft.nameKana} onChange={(e) => set({ nameKana: e.target.value })} />
            {!draft.nameKana && p.nameKanaEstimate && <button className="btn small secondary" onClick={() => set({ nameKana: p.nameKanaEstimate })}>推定: {p.nameKanaEstimate}</button>}
          </div>
        </label>
      </Section>
      {!draft.nameKana && <div className="footer-note" style={{ margin: '6px 22px 0' }}>ふりがなを入力すると五十音順に正しく並びます</div>}
      <Section title="会社">
        {text('会社名', 'company')}
        {text('会社名ふりがな', 'companyKana')}
        {text('部署', 'department')}
        {text('役職', 'title')}
      </Section>
      <Section title="住所">
        {text('郵便番号（123-4567）', 'postalCode', { inputMode: 'numeric' })}
        <label className="field"><span>住所</span><textarea value={draft.address} onChange={(e) => set({ address: e.target.value })} /></label>
      </Section>
      <ListEditor title="携帯電話" values={draft.mobiles} type="tel" onChange={(v) => set({ mobiles: v })} />
      <ListEditor title="固定電話" values={draft.phones} type="tel" onChange={(v) => set({ phones: v })} />
      <ListEditor title="FAX" values={draft.faxes} type="tel" onChange={(v) => set({ faxes: v })} />
      <ListEditor title="メール" values={draft.emails} type="email" onChange={(v) => set({ emails: v })} />
      <ListEditor title="Webサイト" values={draft.websites} type="url" onChange={(v) => set({ websites: v })} />
      <ListEditor title="その他の記載" values={draft.others} onChange={(v) => set({ others: v })} />
      <Section title="メモ">
        <label className="field"><textarea placeholder="交換した場所・話した内容など" value={memo} onChange={(e) => setMemo(e.target.value)} /></label>
      </Section>
      <Section title="タグ">
        {allTags.map((t) => (
          <button key={t.id} className="row" onClick={() => setTagIds(tagIds.includes(t.id) ? tagIds.filter((x) => x !== t.id) : [...tagIds, t.id])}>
            <span className="grow">#{t.name}</span>{tagIds.includes(t.id) && <span style={{ color: 'var(--navy)' }}>✓</span>}
          </button>
        ))}
        <div className="field inline">
          <input placeholder="新しいタグ（例: 展示会2026、テスト:縦書き）" value={newTag} onChange={(e) => setNewTag(e.target.value)} />
          <button className="btn small secondary" onClick={addTag}>追加</button>
        </div>
      </Section>
      <section className="section">
        <button className="btn" disabled={saving} onClick={save}>{mode === 'review' ? 'この内容で登録' : '保存'}</button>
      </section>
      {mode === 'review' && (
        <Section>
          <button className="row" onClick={() => { void pipeline.reprocess(id); navigate('/review'); }}><span style={{ color: 'var(--navy)' }}>OCR をやり直す</span></button>
          <button className="row" onClick={remove}><span className="err">削除</span></button>
        </Section>
      )}
      {viewer && <ImageViewer id={viewer} onClose={() => setViewer(null)} />}
    </>
  );
}

/** 同一人物の可能性があるときの選択肢：既存を更新／情報を追加／別人として登録 */
function DuplicateSection({ person, draft, memo, tagIds }: { person: Person; draft: ParsedCard; memo: string; tagIds: string[] }) {
  const candidates = useLiveQuery(async () => (await db.people.bulkGet(person.duplicateCandidateIds)).filter(Boolean) as Person[], [person.duplicateCandidateIds.join()], []);

  async function resolve(action: 'update' | 'append' | 'separate', existing?: Person) {
    if (action === 'separate') {
      const p = (await db.people.get(person.id))!;
      await updateWithHistory(p, draft, '確認');
      Object.assign(p, { memo, tagIds, status: 'registered', duplicateCandidateIds: [], verified: true });
      await relinkCompany(p); await refreshDerived(p); await db.people.put(p);
      navigate(`/person/${p.id}`);
      return;
    }
    const ex = (await db.people.get(existing!.id))!;
    const old = asCard(ex);
    if (action === 'update') {
      // 新しい名刺の値を優先。空欄の項目は既存の値を残す
      const next: ParsedCard = { ...draft, nameKana: draft.nameKana || old.nameKana, companyKana: draft.companyKana || (draft.company === old.company ? old.companyKana : '') };
      if (old.company && looseKey(old.company) !== looseKey(next.company)) {
        const note = `旧所属: ${[old.company, old.department, old.title].filter(Boolean).join(' ')}（${new Date().toLocaleDateString('ja-JP')}まで）`;
        ex.memo = ex.memo ? ex.memo + '\n' + note : note;
      }
      await updateWithHistory(ex, next, '名刺で更新');
    } else {
      await updateWithHistory(ex, mergeCards(old, draft), '情報を追加');
    }
    if (memo) ex.memo = ex.memo ? ex.memo + '\n' + memo : memo;
    ex.tagIds = [...new Set([...ex.tagIds, ...tagIds])];
    ex.verified = true;
    // 画像（表・裏）を既存の人物へ移し、新しい側を削除
    await db.scans.where('personId').equals(person.id).modify({ personId: ex.id });
    await db.history.where('personId').equals(person.id).modify({ personId: ex.id });
    await relinkCompany(ex); await refreshDerived(ex); await db.people.put(ex);
    const oldCompany = (await db.people.get(person.id))?.companyId;
    await db.people.delete(person.id);
    if (oldCompany) await removeCompanyIfEmpty(oldCompany);
    navigate(`/person/${ex.id}`);
  }

  return (
    <Section title="同一人物の可能性があります" footer="「更新」は新しい名刺の内容で既存データを置き換えます（変更前の値は修正履歴に残り、会社が変わった場合はメモに旧所属を残します）。転職・異動のときはこちら。「情報を追加」は既存の値を残し、空欄と追加の連絡先だけを補います。">
      {candidates.map((c) => {
        const m = findDuplicates({ ...fingerprint(person), name: draft.name, company: draft.company, phones: draft.phones, mobiles: draft.mobiles, emails: draft.emails }, [fingerprint(c)])[0];
        return (
          <div key={c.id} className="row" style={{ display: 'block' }}>
            <div><b>既存: {c.name}</b> <span className="muted small">{[c.companyName, c.department, c.title].filter(Boolean).join(' ')}</span></div>
            {m && <div className="warn small">{m.reasons.join('・')}</div>}
            <div className="btn-row" style={{ marginTop: 8 }}>
              <button className="btn small" onClick={() => resolve('update', c)}>既存データを更新</button>
              <button className="btn small secondary" onClick={() => resolve('append', c)}>既存データに情報を追加</button>
            </div>
          </div>
        );
      })}
      <button className="row" onClick={() => resolve('separate')}><span style={{ color: 'var(--navy)' }}>別人として登録</span></button>
    </Section>
  );
}
