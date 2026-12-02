import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { zipSync } from 'fflate';
import { db, uid } from '../db/db';
import { deleteAll, exportContact } from '../db/store';
import { exportCSV, exportVCF } from '../core/exporters';
import { setSettings, useSettings } from '../settings';
import { navigate } from './router';
import { Header, Section, shareOrDownload } from './components';

async function registered() {
  return db.people.where('status').equals('registered').sortBy('sortKey');
}

export function SettingsPage() {
  const s = useSettings();
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [busy, setBusy] = useState('');
  const imageCount = useLiveQuery(() => db.images.count(), [], 0);

  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => setStorage({ usage: e.usage ?? 0, quota: e.quota ?? 0 }));
    void navigator.storage?.persisted?.().then(setPersisted);
  }, [imageCount]);

  async function exportCsv() {
    setBusy('csv');
    const contacts = await Promise.all((await registered()).map(exportContact));
    await shareOrDownload(new Blob([exportCSV(contacts)], { type: 'text/csv' }), '名刺一覧.csv');
    setBusy('');
  }
  async function exportVcf() {
    setBusy('vcf');
    const contacts = await Promise.all((await registered()).map(exportContact));
    await shareOrDownload(new Blob([exportVCF(contacts)], { type: 'text/vcard' }), '名刺一覧.vcf');
    setBusy('');
  }
  async function exportImages() {
    setBusy('img');
    const files: Record<string, Uint8Array> = {};
    for (const p of await registered()) {
      const company = p.companyId ? (await db.companies.get(p.companyId))?.name ?? p.companyName : p.companyName;
      for (const sc of await db.scans.where('personId').equals(p.id).toArray()) {
        const img = await db.images.get(sc.processedImageId || sc.originalImageId);
        if (!img) continue;
        const base = [p.name, company, sc.side === 'front' ? '表' : '裏'].filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, '_');
        let name = `${base}.jpg`, n = 2;
        while (files[name]) name = `${base}_${n++}.jpg`;
        files[name] = new Uint8Array(await img.blob.arrayBuffer());
      }
    }
    // JPEG は圧縮済みなので無圧縮で格納
    const zip = zipSync(files, { level: 0 });
    await shareOrDownload(new Blob([zip as BlobPart], { type: 'application/zip' }), '名刺画像.zip');
    setBusy('');
  }
  async function wipe() {
    const t = prompt('名刺・会社・画像がすべて削除され、元に戻せません。先にバックアップを取ってください。\n確認のため「削除」と入力してください。');
    if (t !== '削除') return;
    await deleteAll();
    alert('すべてのデータを削除しました。');
  }

  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

  return (
    <>
      <Header title="設定" large />
      <Section title="バックアップ" footer={s.lastBackupAt ? `前回のバックアップ: ${new Date(s.lastBackupAt).toLocaleString('ja-JP')}` : 'まだバックアップがありません。機種変更・故障に備えて定期的に作成してください。自動同期は行いません。'}>
        <button className="row" onClick={() => navigate('/backup')}><span className="grow">データをバックアップ</span><span className="chev">›</span></button>
        <button className="row" onClick={() => navigate('/restore')}><span className="grow">バックアップから復元</span><span className="chev">›</span></button>
      </Section>
      <Section title="書き出し">
        <button className="row" disabled={!!busy} onClick={exportCsv}><span className="grow">CSV 出力（Excel など）</span>{busy === 'csv' && <span className="muted">作成中…</span>}</button>
        <button className="row" disabled={!!busy} onClick={exportVcf}><span className="grow">VCF 出力（iPhone の連絡先など）</span>{busy === 'vcf' && <span className="muted">作成中…</span>}</button>
        <button className="row" disabled={!!busy} onClick={exportImages}><span className="grow">名刺画像を出力（ZIP）</span>{busy === 'img' && <span className="muted">作成中…</span>}</button>
      </Section>
      <Section title="OCR 設定" footer="氏名・会社名の OCR 信頼度が基準未満のときは、自動登録せず要確認にします。">
        <label className="row"><span className="grow">品質チェックを通過したら自動登録</span><input type="checkbox" checked={s.autoRegister} onChange={(e) => setSettings({ autoRegister: e.target.checked })} /></label>
        <label className="row"><span className="grow">読み取りが不十分なら補正を変えて再解析</span><input type="checkbox" checked={s.retryEnabled} onChange={(e) => setSettings({ retryEnabled: e.target.checked })} /></label>
        <label className="row"><span className="grow">会社名が無い名刺も自動登録</span><input type="checkbox" checked={s.allowMissingCompany} onChange={(e) => setSettings({ allowMissingCompany: e.target.checked })} /></label>
        <label className="row" style={{ display: 'block' }}>
          <div>要確認にする信頼度の基準: {Math.round(s.minConfidence * 100)}%</div>
          <input type="range" min={0.3} max={0.95} step={0.05} value={s.minConfidence} style={{ width: '100%' }} onChange={(e) => setSettings({ minConfidence: Number(e.target.value) })} />
        </label>
        <label className="row"><span className="grow">撮影音</span><input type="checkbox" checked={s.captureSound} onChange={(e) => setSettings({ captureSound: e.target.checked })} /></label>
      </Section>
      <Section title="カテゴリー・確認">
        <button className="row" onClick={() => navigate('/industries')}><span className="grow">業種の管理</span><span className="chev">›</span></button>
        <button className="row" onClick={() => navigate('/review')}><span className="grow">要確認リスト</span><span className="chev">›</span></button>
        <button className="row" onClick={() => navigate('/accuracy')}><span className="grow">読み取り精度レポート・整合性チェック</span><span className="chev">›</span></button>
      </Section>
      <Section title="プライバシー" footer="名刺の画像と文字認識（OCR）はこの iPhone の中だけで処理され、外部のサーバーへは送信されません。データはこの iPhone のブラウザ内（ホーム画面に追加したアプリ内）に保存されます。iPhone 本体のパスコード・Face ID で保護されます。">
        <div className="row"><span className="grow">データの永続保存</span><span className={persisted ? 'ok' : 'warn'}>{persisted === null ? '不明' : persisted ? '有効' : '未許可'}</span></div>
      </Section>
      <Section title="ストレージ">
        <div className="row"><span className="grow">使用量（画像 {imageCount} 枚を含む）</span>{storage ? mb(storage.usage) : '—'}</div>
        <div className="row"><span className="grow">使用できる上限の目安</span>{storage ? mb(storage.quota) : '—'}</div>
      </Section>
      <Section>
        <button className="row" onClick={wipe}><span className="err">すべてのデータを削除</span></button>
      </Section>
      <div className="footer-note" style={{ margin: '16px 22px' }}>文字認識: PaddleOCR（PP-OCRv5, Apache License 2.0）／読み推定: kuromoji.js・IPA 辞書</div>
    </>
  );
}

export function IndustriesPage() {
  const industries = useLiveQuery(() => db.industries.orderBy('sortOrder').toArray(), [], []);
  const companies = useLiveQuery(() => db.companies.toArray(), [], []);
  const [name, setName] = useState('');
  async function add() {
    const n = name.trim();
    if (!n) return;
    await db.industries.add({ id: uid(), name: n, sortOrder: Math.max(0, ...industries.map((i) => i.sortOrder)) + 1 });
    setName('');
  }
  async function remove(id: string) {
    if (!confirm('この業種を削除しますか？（設定されている会社は「未設定」になります）')) return;
    await db.companies.where('industryId').equals(id).modify({ industryId: null });
    await db.industries.delete(id);
  }
  return (
    <>
      <Header title="業種" />
      <Section footer="業種は会社ごとに設定し、所属する人物にも反映されます。">
        {industries.map((i) => (
          <div key={i.id} className="row">
            <span className="grow">{i.name}</span>
            <span className="muted small">{companies.filter((c) => c.industryId === i.id).length}社</span>
            <button className="iconbtn err" onClick={() => remove(i.id)} aria-label="削除">✕</button>
          </div>
        ))}
        <div className="field inline"><input placeholder="業種を追加" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn small secondary" onClick={add}>追加</button></div>
      </Section>
    </>
  );
}
