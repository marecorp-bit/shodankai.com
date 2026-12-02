import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Person } from '../db/db';
import { matchesQuery } from '../db/store';
import { ALL_SECTIONS } from '../core/text';
import { navigate, useQueryParam } from './router';
import { Header, PersonRow } from './components';

/** 名刺一覧（五十音順の電話帳） */
export default function ListPage() {
  const people = useLiveQuery(() => db.people.where('status').equals('registered').sortBy('sortKey'), [], [] as Person[]);
  const companies = useLiveQuery(() => db.companies.toArray(), [], []);
  const industries = useLiveQuery(() => db.industries.orderBy('sortOrder').toArray(), [], []);
  const tags = useLiveQuery(() => db.tags.orderBy('name').toArray(), [], []);
  const initialCompany = useQueryParam('company');
  const [query, setQuery] = useState('');
  const [companyId, setCompanyId] = useState(initialCompany ?? '');
  const [industryId, setIndustryId] = useState('');
  const [tagId, setTagId] = useState('');
  const [showFilters, setShowFilters] = useState(!!initialCompany);
  const [cur, setCur] = useState<string | null>(null);
  const refs = useRef<Record<string, HTMLDivElement | null>>({});

  const industryOf = useMemo(() => new Map(companies.map((c) => [c.id, c.industryId])), [companies]);
  const filtered = people.filter((p) =>
    (!companyId || p.companyId === companyId) &&
    (!industryId || (p.companyId && industryOf.get(p.companyId) === industryId)) &&
    (!tagId || p.tagIds.includes(tagId)) &&
    matchesQuery(p, query));
  const sections = ALL_SECTIONS.map((s) => ({ title: s, people: filtered.filter((p) => p.section === s) })).filter((s) => s.people.length);
  const available = new Set(sections.map((s) => s.title));
  const filtering = !!(companyId || industryId || tagId);

  const jump = (s: string) => {
    if (!available.has(s)) return;
    setCur(s);
    refs.current[s]?.scrollIntoView({ block: 'start' });
  };
  const onIndexTouch = (e: React.TouchEvent | React.PointerEvent) => {
    const y = 'touches' in e ? e.touches[0].clientY : e.clientY;
    const el = document.elementFromPoint(window.innerWidth - 14, y) as HTMLElement | null;
    const s = el?.dataset?.section;
    if (s && s !== cur) jump(s);
  };

  return (
    <>
      <Header title="名刺一覧" large right={<button className="navbtn right" onClick={() => setShowFilters(!showFilters)}>{filtering ? '絞込中' : '絞り込み'}</button>} />
      <div className="header" style={{ top: 'calc(env(safe-area-inset-top) + 56px)', paddingTop: 0 }}>
        <div className="search">
          <input type="search" placeholder="氏名・会社・電話番号・住所など" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {showFilters && (
          <div className="chips">
            <select className="chip" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              <option value="">すべての会社</option>
              {companies.filter((c) => people.some((p) => p.companyId === c.id)).sort((a, b) => a.name.localeCompare(b.name, 'ja')).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className="chip" value={industryId} onChange={(e) => setIndustryId(e.target.value)}>
              <option value="">すべての業種</option>
              {industries.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <select className="chip" value={tagId} onChange={(e) => setTagId(e.target.value)}>
              <option value="">すべてのタグ</option>
              {tags.map((t) => <option key={t.id} value={t.id}>#{t.name}</option>)}
            </select>
            {filtering && <button className="chip" onClick={() => { setCompanyId(''); setIndustryId(''); setTagId(''); }}>解除</button>}
          </div>
        )}
      </div>
      <div className="list-wrap">
        {sections.map((s) => (
          <div key={s.title}>
            <div className="section-head" ref={(el) => { refs.current[s.title] = el; }}>{s.title}</div>
            {s.people.map((p) => <PersonRow key={p.id} p={p} onClick={() => navigate(`/person/${p.id}`)} />)}
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="empty">{people.length === 0 ? '名刺がありません。\nスキャンタブから登録できます。' : '該当する名刺がありません'}</div>
        )}
        {filtered.length > 0 && <div className="empty small">{filtered.length}件</div>}
      </div>
      {!query && sections.length > 0 && (
        <div className="index-bar" aria-label="五十音インデックス"
          onTouchStart={onIndexTouch} onTouchMove={onIndexTouch} onTouchEnd={() => setCur(null)}
          onPointerDown={(e) => { if (e.pointerType === 'mouse') onIndexTouch(e); }}>
          {ALL_SECTIONS.map((s) => (
            <span key={s} data-section={s} className={`${available.has(s) ? '' : 'off'} ${cur === s ? 'cur' : ''}`} onClick={() => jump(s)}>{s}</span>
          ))}
        </div>
      )}
    </>
  );
}
