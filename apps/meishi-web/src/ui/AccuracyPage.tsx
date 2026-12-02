import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Person } from '../db/db';
import { asCard, checkIntegrity, type IntegrityReport } from '../db/store';
import { emptyStats, addToStats, rate, type AccuracyStats, type FieldStat } from '../core/evaluation';
import { pipeline, usePipeline } from '../scan/pipeline';
import { Header, Section } from './components';

/** 目標値（docs/TEST_PLAN.md と同じ） */
const TARGETS = { name: 0.95, company: 0.95, phone: 0.97, email: 0.97, classification: 0.9, auto: 0.75, review: 0.25, misreg: 0.02 };

function stats(people: Person[]): AccuracyStats {
  const s = emptyStats();
  for (const p of people) {
    if (!p.initialVerdict) continue;
    s.scanned++;
    if (p.initialVerdict === 'autoRegister') s.autoRegistered++;
    else if (p.initialVerdict === 'needsReview') s.needsReview++;
    else s.failed++;
    if (p.verified && p.ocrSnapshot) addToStats(s, p.ocrSnapshot, asCard(p), p.initialVerdict);
  }
  return s;
}

function Rate({ label, value, n, target, lower }: { label: string; value: number | null; n: number; target: number; lower?: boolean }) {
  const ok = value !== null && (lower ? value <= target : value >= target);
  return (
    <div className="row">
      <div className="grow"><div>{label}</div><div className="small muted">目標 {lower ? '≦' : '≧'}{Math.round(target * 100)}%</div></div>
      {value === null ? <span className="muted">データなし</span> : <span className={ok ? 'ok' : 'warn'}>{Math.round(value * 100)}%（n={n}）</span>}
    </div>
  );
}

function StatRows({ s }: { s: AccuracyStats }) {
  const f = (x: FieldStat) => [rate(x), x.total] as const;
  return (
    <>
      <div className="row"><span className="grow">スキャン数</span>{s.scanned}</div>
      <Rate label="氏名 正答率" value={f(s.name)[0]} n={f(s.name)[1]} target={TARGETS.name} />
      <Rate label="会社名 正答率" value={f(s.company)[0]} n={f(s.company)[1]} target={TARGETS.company} />
      <Rate label="電話番号 正答率" value={f(s.phone)[0]} n={f(s.phone)[1]} target={TARGETS.phone} />
      <Rate label="メール 正答率" value={f(s.email)[0]} n={f(s.email)[1]} target={TARGETS.email} />
      <Rate label="項目分類 正答率" value={f(s.classification)[0]} n={f(s.classification)[1]} target={TARGETS.classification} />
      <Rate label="自動登録率" value={s.scanned ? s.autoRegistered / s.scanned : null} n={s.scanned} target={TARGETS.auto} />
      <Rate label="要確認率" value={s.scanned ? (s.needsReview + s.failed) / s.scanned : null} n={s.scanned} target={TARGETS.review} lower />
      <Rate label="誤登録率（自動登録後に氏名・会社名を修正）" value={s.autoRegisteredVerified ? s.misregistered / s.autoRegisteredVerified : null} n={s.autoRegisteredVerified} target={TARGETS.misreg} lower />
    </>
  );
}

export default function AccuracyPage() {
  const people = useLiveQuery(() => db.people.toArray(), [], [] as Person[]);
  const tags = useLiveQuery(() => db.tags.toArray(), [], []);
  const state = usePipeline();
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const check = async () => setIntegrity(await checkIntegrity(new Set(state.queuedPersonIds)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void check(); }, []);

  const testTags = tags.filter((t) => t.name.startsWith('テスト:')).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  const healthy = integrity && integrity.stuckProcessing === 0 && integrity.missingOriginals === 0 && integrity.missingProcessed === 0;

  return (
    <>
      <Header title="精度レポート" />
      <Section title="全体" footer="正答率は「確認済み」の名刺（編集画面で保存した名刺）について、OCR の抽出値が修正されずに残った割合です。条件別に測るには「テスト:縦書き」のように「テスト:」で始まるタグを付けます。">
        <StatRows s={stats(people)} />
      </Section>
      {testTags.map((t) => (
        <Section key={t.id} title={t.name}><StatRows s={stats(people.filter((p) => p.tagIds.includes(t.id)))} /></Section>
      ))}
      <Section title="連続取り込みテスト（データ欠損・重複撮影の確認）" footer="100枚以上を連続でスキャンした後、スキャン画面の「撮影」件数と実際にかざした枚数を比べ、下の値がすべて 0 であることを確認します。">
        {integrity && (
          <>
            <div className="row"><span className="grow">人物レコード</span>{integrity.people}</div>
            <div className="row"><span className="grow">名刺画像（面）</span>{integrity.scans}</div>
            <div className="row"><span className="grow">処理が止まったもの</span><span className={integrity.stuckProcessing ? 'err' : ''}>{integrity.stuckProcessing}</span></div>
            <div className="row"><span className="grow">元画像の欠損</span><span className={integrity.missingOriginals ? 'err' : ''}>{integrity.missingOriginals}</span></div>
            <div className="row"><span className="grow">補正画像の欠損</span><span className={integrity.missingProcessed ? 'err' : ''}>{integrity.missingProcessed}</span></div>
            <div className="row"><span className="grow">参照されていない画像</span>{integrity.orphanImages}</div>
            <div className={`row ${healthy ? 'ok' : 'err'}`}>{healthy ? '✓ データ欠損はありません' : '✕ 問題があります'}</div>
          </>
        )}
        <button className="row" onClick={check}><span style={{ color: 'var(--navy)' }}>整合性をチェック</span></button>
        <div className="row"><span className="grow">スキャン画面の撮影件数（今回）</span>{state.captured}</div>
        <button className="row" onClick={() => pipeline.resetCounts()}><span style={{ color: 'var(--navy)' }}>スキャン画面の件数をリセット</span></button>
      </Section>
    </>
  );
}
