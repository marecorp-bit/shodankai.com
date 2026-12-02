import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Person, type CardScan } from '../db/db';
import { navigate } from './router';
import { Header, Section, StoredImg } from './components';

/** 要確認リスト（分類の問題・重複の可能性・読み取り失敗・処理中） */
export default function ReviewPage() {
  const people = useLiveQuery(() => db.people.where('status').anyOf('needsReview', 'failed', 'processing').reverse().sortBy('createdAt'), [], [] as Person[]);
  const fronts = useLiveQuery(async () => {
    const m = new Map<string, CardScan>();
    for (const s of await db.scans.where('personId').anyOf(people.map((p) => p.id)).toArray()) if (s.side === 'front' && !m.has(s.personId)) m.set(s.personId, s);
    return m;
  }, [people.map((p) => p.id).join()], new Map());

  return (
    <>
      <Header title={`要確認（${people.length}）`} />
      {people.length === 0 && <div className="empty">要確認の名刺はありません</div>}
      {people.length > 0 && (
        <Section footer="誤認識の可能性がある名刺は、自動では登録せずここに入ります。画像を見ながら内容を確認して「登録」してください。">
          {people.map((p) => {
            const s = fronts.get(p.id);
            const reason = p.status === 'processing' ? '処理中…' : p.issues.find((i) => i.severity === 'error')?.message ?? '要確認';
            return (
              <button key={p.id} className="row" disabled={p.status === 'processing'} onClick={() => navigate(`/person/${p.id}/review`)}>
                <div style={{ width: 96, flexShrink: 0 }}>{s && <StoredImg id={s.processedImageId || s.originalImageId} />}</div>
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{p.name || '（氏名未確定）'}</div>
                  {p.companyName && <div className="small" style={{ color: 'var(--navy)' }}>{p.companyName}</div>}
                  <div className={`small ${p.status === 'failed' ? 'err' : 'warn'}`}>{reason}</div>
                </div>
              </button>
            );
          })}
        </Section>
      )}
    </>
  );
}
