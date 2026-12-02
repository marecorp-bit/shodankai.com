import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Company, type Person } from '../db/db';
import { refreshDerived } from '../db/store';
import { exactKey, findVariantGroups } from '../core/company';
import { sortKey, toHiragana } from '../core/text';
import { navigate } from './router';
import { Header, Section, PersonRow } from './components';

async function refreshMembers(companyId: string) {
  for (const p of await db.people.where('companyId').equals(companyId).toArray()) { await refreshDerived(p); await db.people.put(p); }
}

/** 会社一覧 */
export function CompaniesPage() {
  const companies = useLiveQuery(() => db.companies.toArray(), [], [] as Company[]);
  const people = useLiveQuery(() => db.people.where('status').equals('registered').toArray(), [], [] as Person[]);
  const industries = useLiveQuery(() => db.industries.orderBy('sortOrder').toArray(), [], []);
  const [query, setQuery] = useState('');
  const [industryId, setIndustryId] = useState('');
  const counts = new Map<string, number>();
  for (const p of people) if (p.companyId) counts.set(p.companyId, (counts.get(p.companyId) ?? 0) + 1);
  const indName = new Map(industries.map((i) => [i.id, i.name]));
  const q = query.trim().toLowerCase();
  const visible = companies
    .filter((c) => counts.get(c.id))
    .filter((c) => !industryId || c.industryId === industryId)
    .filter((c) => !q || c.name.toLowerCase().includes(q) || c.nameKana.includes(toHiragana(q)) || (indName.get(c.industryId ?? '') ?? '').includes(q))
    .sort((a, b) => sortKey(a.nameKana, a.name).localeCompare(sortKey(b.nameKana, b.name), 'ja'));

  return (
    <>
      <Header title="会社一覧" large right={<button className="navbtn right" onClick={() => navigate('/merge')}>表記揺れ</button>} />
      <div className="header" style={{ top: 'calc(env(safe-area-inset-top) + 56px)', paddingTop: 0 }}>
        <div className="search">
          <input type="search" placeholder="会社名・業種" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="chip" value={industryId} onChange={(e) => setIndustryId(e.target.value)}>
            <option value="">全業種</option>
            {industries.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </div>
      </div>
      <Section>
        {visible.length === 0 && <div className="row muted">会社がありません</div>}
        {visible.map((c) => (
          <button key={c.id} className="row" onClick={() => navigate(`/company/${c.id}`)}>
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{c.name}</div>
              <div className={`small ${c.industryId ? '' : 'muted'}`} style={c.industryId ? { color: 'var(--navy)' } : undefined}>{indName.get(c.industryId ?? '') ?? '業種未設定'}</div>
            </div>
            <span className="muted">{counts.get(c.id)}名</span><span className="chev">›</span>
          </button>
        ))}
      </Section>
    </>
  );
}

/** 会社詳細：業種の設定と所属人物 */
export function CompanyPage({ id }: { id: string }) {
  const c = useLiveQuery(() => db.companies.get(id), [id]);
  const people = useLiveQuery(() => db.people.where('companyId').equals(id).sortBy('sortKey'), [id], [] as Person[]);
  const industries = useLiveQuery(() => db.industries.orderBy('sortOrder').toArray(), [], []);
  const [name, setName] = useState<string | null>(null);
  if (!c) return <Header title="会社" />;
  const registered = people.filter((p) => p.status === 'registered');

  async function saveName() {
    if (name === null || name.trim() === c!.name) return;
    const key = exactKey(name);
    await db.companies.update(id, { name: name.trim(), exactKey: key, aliasKeys: [...new Set([...c!.aliasKeys, c!.exactKey])] });
    await refreshMembers(id);
  }

  return (
    <>
      <Header title={c.name} />
      <Section title="会社情報" footer="業種は会社ごとに設定し、所属する人物の検索・絞り込みにも反映されます。">
        <label className="field"><span>会社名</span><input value={name ?? c.name} onChange={(e) => setName(e.target.value)} onBlur={saveName} /></label>
        <label className="field"><span>ふりがな</span><input defaultValue={c.nameKana} onBlur={(e) => db.companies.update(id, { nameKana: e.target.value })} /></label>
        <label className="field"><span>業種</span>
          <select value={c.industryId ?? ''} onChange={async (e) => { await db.companies.update(id, { industryId: e.target.value || null }); await refreshMembers(id); }}>
            <option value="">未設定</option>
            {industries.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
        <label className="field"><span>メモ</span><textarea defaultValue={c.memo} onBlur={(e) => db.companies.update(id, { memo: e.target.value })} /></label>
      </Section>
      <Section title={`所属（${registered.length}名）`}>
        {registered.map((p) => <PersonRow key={p.id} p={p} onClick={() => navigate(`/person/${p.id}`)} />)}
      </Section>
      {people.length > registered.length && <div className="banner">要確認の名刺が {people.length - registered.length} 件あります</div>}
      <section className="section"><button className="btn secondary" onClick={() => navigate(`/list?company=${id}`)}>名刺一覧でこの会社に絞り込む</button></section>
    </>
  );
}

/** 会社名の表記揺れ候補（自動では統合しない） */
export function MergePage() {
  const companies = useLiveQuery(() => db.companies.toArray(), [], [] as Company[]);
  const counts = useLiveQuery(async () => {
    const m = new Map<string, number>();
    for (const p of await db.people.toArray()) if (p.companyId) m.set(p.companyId, (m.get(p.companyId) ?? 0) + 1);
    return m;
  }, [], new Map<string, number>());
  const [dismissed, setDismissed] = useState<string[]>(() => JSON.parse(localStorage.getItem('meishi.dismissedMerges') ?? '[]'));
  const groups = findVariantGroups(companies.map((c) => ({ id: c.id, name: c.name })))
    .filter((g) => !dismissed.includes([...g.ids].sort().join(',')));

  async function merge(ids: string[], targetId: string) {
    const target = (await db.companies.get(targetId))!;
    const aliases = new Set(target.aliasKeys);
    for (const id of ids) {
      if (id === targetId) continue;
      const c = await db.companies.get(id);
      if (!c) continue;
      aliases.add(c.exactKey); c.aliasKeys.forEach((a) => aliases.add(a));
      await db.people.where('companyId').equals(id).modify({ companyId: targetId });
      if (!target.industryId && c.industryId) target.industryId = c.industryId;
      if (!target.nameKana && c.nameKana) target.nameKana = c.nameKana;
      await db.companies.delete(id);
    }
    await db.companies.put({ ...target, aliasKeys: [...aliases] });
    await refreshMembers(targetId);
  }

  function dismiss(ids: string[]) {
    const next = [...dismissed, [...ids].sort().join(',')];
    setDismissed(next);
    localStorage.setItem('meishi.dismissedMerges', JSON.stringify(next));
  }

  return (
    <>
      <Header title="表記揺れの確認" />
      {groups.length === 0 && <div className="empty">表記揺れの候補はありません</div>}
      {groups.map((g) => (
        <Section key={g.ids.join()} title={g.reason}>
          {g.ids.map((id) => {
            const c = companies.find((x) => x.id === id);
            if (!c) return null;
            return (
              <div key={id} className="row">
                <div className="grow"><div>{c.name}</div><div className="small muted">{counts.get(id) ?? 0}名</div></div>
                <button className="btn small secondary" onClick={() => merge(g.ids, id)}>この名称に統合</button>
              </div>
            );
          })}
          <button className="row" onClick={() => dismiss(g.ids)}><span className="small" style={{ color: 'var(--navy)' }}>別の会社として扱う</span></button>
        </Section>
      ))}
    </>
  );
}
