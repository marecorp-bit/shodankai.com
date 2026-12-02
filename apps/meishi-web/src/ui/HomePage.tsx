import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { usePipeline } from '../scan/pipeline';
import { useSettings } from '../settings';
import { navigate } from './router';
import { Header, PersonRow, Section, Icon } from './components';

const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export default function HomePage() {
  const registered = useLiveQuery(() => db.people.where('status').equals('registered').count(), [], 0);
  const review = useLiveQuery(() => db.people.where('status').anyOf('needsReview', 'failed').count(), [], 0);
  const companies = useLiveQuery(async () => {
    const ids = new Set((await db.people.where('status').equals('registered').toArray()).map((p) => p.companyId).filter(Boolean));
    return ids.size;
  }, [], 0);
  const recent = useLiveQuery(() => db.people.where('status').equals('registered').reverse().sortBy('createdAt').then((a) => a.slice(0, 10)), [], []);
  const state = usePipeline();
  const settings = useSettings();
  const daysSinceBackup = settings.lastBackupAt ? Math.floor((Date.now() - settings.lastBackupAt) / 86400000) : null;

  return (
    <>
      <Header title="名刺帳" large />
      {!isStandalone() && (
        <div className="banner">
          <b>ホーム画面に追加して使ってください。</b><br />
          Safari の共有ボタン → 「ホーム画面に追加」。ブラウザのタブのまま使うと、しばらく使わない間にデータが消えることがあります。
        </div>
      )}
      {registered > 0 && (daysSinceBackup === null || daysSinceBackup >= 14) && (
        <div className="banner info" onClick={() => navigate('/backup')}>
          {daysSinceBackup === null ? 'まだバックアップがありません。' : `前回のバックアップから${daysSinceBackup}日経っています。`}
          機種変更や故障に備えて、設定からバックアップを作成してください。
        </div>
      )}
      <section className="section">
        <div className="stats">
          <div className="stat"><div className="t">登録済み名刺</div><div className="n">{registered}</div></div>
          <div className="stat"><div className="t">会社</div><div className="n">{companies}</div></div>
        </div>
      </section>
      <section className="section">
        <button className="btn" style={{ minHeight: 58, fontSize: 19 }} onClick={() => navigate('/scan')}>
          <Icon name="camera" size={26} /> スキャンを開始
        </button>
      </section>
      <Section>
        <button className="row" onClick={() => navigate('/review')}>
          <span className={`grow ${review ? 'warn' : ''}`}>要確認</span>
          <span className="muted">{review}件</span><span className="chev">›</span>
        </button>
        {state.processing > 0 && <div className="row"><span className="grow">OCR 処理中</span><span className="muted">{state.processing}件</span></div>}
      </Section>
      <Section title="最近追加した名刺">
        {recent.length === 0 && <div className="row muted">まだ名刺がありません。スキャンから登録できます。</div>}
        {recent.map((p) => <PersonRow key={p.id} p={p} onClick={() => navigate(`/person/${p.id}`)} />)}
      </Section>
    </>
  );
}
