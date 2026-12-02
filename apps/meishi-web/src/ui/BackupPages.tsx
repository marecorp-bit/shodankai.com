import { useState } from 'react';
import { createBackup, readBackupFiles, restoreBackup, type RestoreData } from '../backup/backup';
import { setSettings } from '../settings';
import { Header, Section, shareOrDownload } from './components';

function stamp() {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

export function BackupPage() {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');
  const [files, setFiles] = useState<{ blob: Blob; name: string }[]>([]);

  async function run() {
    setBusy(true); setMsg(''); setProgress(0); setFiles([]);
    try {
      const blobs = await createBackup(pw, setProgress);
      const s = stamp();
      const named = blobs.map((blob, i) => ({ blob, name: blobs.length > 1 ? `名刺帳バックアップ_${s}_${i + 1}of${blobs.length}.meishibackup` : `名刺帳バックアップ_${s}.meishibackup` }));
      setFiles(named);
      setSettings({ lastBackupAt: Date.now() });
      setMsg(named.length > 1 ? `バックアップを ${named.length} 個のファイルに分けて作成しました。すべて保存してください。` : 'バックアップを作成しました。「保存」から保存先を選んでください。');
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }

  return (
    <>
      <Header title="バックアップ" />
      <Section footer="名刺の画像と全データを、パスワードで暗号化（AES-256）したファイルにします。パスワードはどこにも保存されません。忘れると復元できないので、別に控えてください。保存先は「ファイル」アプリ（iCloud Drive やこの iPhone 内）や AirDrop などから選べます。">
        <label className="field"><span>パスワード（8文字以上）</span><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <label className="field"><span>パスワード（確認）</span><input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
      </Section>
      {pw2 && pw !== pw2 && <div className="footer-note err" style={{ margin: '6px 22px' }}>パスワードが一致しません</div>}
      <section className="section">
        <button className="btn" disabled={busy || pw.length < 8 || pw !== pw2} onClick={run}>{busy ? '作成中…' : 'バックアップを作成'}</button>
        {busy && <div className="progress" style={{ marginTop: 10 }}><div style={{ width: `${progress * 100}%` }} /></div>}
      </section>
      {msg && <div className="banner info">{msg}</div>}
      {files.length > 0 && (
        <Section>
          {files.map((f) => (
            <button key={f.name} className="row" onClick={() => shareOrDownload(f.blob, f.name)}>
              <div className="grow"><div className="small">{f.name}</div><div className="small muted">{(f.blob.size / 1024 / 1024).toFixed(1)} MB</div></div>
              <span style={{ color: 'var(--navy)' }}>保存</span>
            </button>
          ))}
        </Section>
      )}
    </>
  );
}

export function RestorePage() {
  const [pw, setPw] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');
  const [data, setData] = useState<RestoreData | null>(null);

  async function verify() {
    setBusy(true); setMsg('復号・検証しています…'); setData(null);
    try {
      const d = await readBackupFiles(files, pw, setProgress);
      setData(d);
      setMsg('');
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }

  async function restore() {
    if (!data) return;
    if (!confirm('現在のデータをすべて削除し、バックアップの内容に置き換えます。よろしいですか？')) return;
    setBusy(true);
    try {
      await restoreBackup(data);
      setMsg(`復元しました（名刺 ${data.snapshot.people.length} 件）。`);
      setData(null);
    } catch (e) { setMsg('復元に失敗しました: ' + (e as Error).message); }
    setBusy(false);
  }

  return (
    <>
      <Header title="復元" />
      <Section footer="バックアップ作成時のパスワードを入力し、ファイルを選んでください。複数のファイルに分かれている場合は、すべて選んでください。先に内容を検証し、問題が無い場合だけ置き換えます。">
        <label className="field"><span>パスワード</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <label className="field"><span>バックアップファイル</span>
          <input type="file" multiple onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setData(null); }} />
        </label>
      </Section>
      <section className="section">
        <button className="btn" disabled={busy || !pw || !files.length} onClick={verify}>{busy && !data ? '検証中…' : '内容を検証'}</button>
        {busy && <div className="progress" style={{ marginTop: 10 }}><div style={{ width: `${progress * 100}%` }} /></div>}
      </section>
      {msg && <div className="banner">{msg}</div>}
      {data && (
        <>
          <Section title="バックアップの内容">
            <div className="row"><span className="grow">作成日時</span>{new Date(data.snapshot.createdAt).toLocaleString('ja-JP')}</div>
            <div className="row"><span className="grow">名刺</span>{data.snapshot.people.length} 件</div>
            <div className="row"><span className="grow">会社</span>{data.snapshot.companies.length} 社</div>
            <div className="row"><span className="grow">画像</span>{data.images.size} 枚</div>
          </Section>
          <section className="section"><button className="btn danger" disabled={busy} onClick={restore}>このバックアップで置き換える</button></section>
        </>
      )}
    </>
  );
}
