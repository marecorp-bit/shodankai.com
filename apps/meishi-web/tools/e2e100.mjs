// 連続取り込みテスト：N 枚の名刺画像をまとめて取り込み、処理の停止・データ欠損が無いこと、読み取り精度を確認する。
// 使い方: npx vite preview --port 4173 & NODE_PATH=$(npm root -g) node tools/e2e100.mjs <画像ディレクトリ（answers.json を含む）>
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const dir = process.argv[2];
const answers = JSON.parse(readFileSync(`${dir}/answers.json`, 'utf8'));
const files = readdirSync(dir).filter((f) => f.endsWith('.jpg')).sort();
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto('http://localhost:4173/#/scan');
await page.waitForSelector('.shutter');
const t0 = Date.now();
await page.setInputFiles('input[type=file]', files.map((f) => `${dir}/${f}`));
let last = '';
for (let i = 0; i < 1800; i++) {
  await page.waitForTimeout(2000);
  const c = await page.$$eval('.counts b', (bs) => bs.map((b) => Number(b.textContent)));
  const s = c.join('/');
  if (s !== last && i % 5 === 0) { console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s 撮影/処理中/登録/要確認/失敗 = ${s}`); last = s; }
  if (c[0] === files.length && c[1] === 0) { console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s 完了 ${s}`); break; }
}
const elapsed = (Date.now() - t0) / 1000;

// DB から結果を読み出し、取り込み順（スキャンの作成順）で正解と突き合わせる
const rows = await page.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('meishi');
  r.onsuccess = () => {
    const tx = r.result.transaction(['people', 'scans', 'images']);
    const out = {};
    tx.objectStore('people').getAll().onsuccess = (e) => { out.people = e.target.result; };
    tx.objectStore('scans').getAll().onsuccess = (e) => { out.scans = e.target.result; };
    tx.objectStore('images').getAllKeys().onsuccess = (e) => { out.images = e.target.result; };
    tx.oncomplete = () => resolve(out);
  };
}));
const scans = rows.scans.sort((a, b) => a.createdAt - b.createdAt);
const people = new Map(rows.people.map((p) => [p.id, p]));
const norm = (s) => (s ?? '').replace(/[\s　]/g, '');
const digits = (a) => (a ?? []).map((x) => x.replace(/\D/g, '')).sort().join(',');
const score = { name: 0, company: 0, phone: 0, mobile: 0, fax: 0, email: 0, postal: 0, dept: 0, title: 0 };
let auto = 0, review = 0, failed = 0, wrongAuto = 0;
const errorsByCard = [];
scans.forEach((s, i) => {
  const p = people.get(s.personId), a = answers[files[i]];
  if (!p || !a) return;
  const ok = {
    name: norm(p.name) === norm(a.name), company: p.companyName === a.company, phone: digits(p.phones) === digits(a.phones),
    mobile: digits(p.mobiles) === digits(a.mobiles), fax: digits(p.faxes) === digits(a.faxes), email: (p.emails ?? []).join() === a.emails.join(),
    postal: p.postalCode === a.postalCode, dept: norm(p.department) === norm(a.department), title: norm(p.title) === norm(a.title),
  };
  for (const k of Object.keys(ok)) score[k] += ok[k] ? 1 : 0;
  if (p.initialVerdict === 'autoRegister') { auto++; if (!ok.name || !ok.company) wrongAuto++; }
  else if (p.initialVerdict === 'failed') failed++; else review++;
  const bad = Object.keys(ok).filter((k) => !ok[k]);
  const why = p.initialVerdict !== 'autoRegister' ? `［${(p.issues ?? []).filter((x) => x.severity === 'error').map((x) => x.message).join('／')}］ ` : '';
  if (bad.length || why) errorsByCard.push(`${files[i]}(${a.angle}°) ${p.initialVerdict} ${why}×${bad.join(',')}: ` +
    bad.map((k) => ({ name: `${p.name}≠${a.name}`, company: `${p.companyName}≠${a.company}`, phone: `${p.phones}≠${a.phones}`, mobile: `${p.mobiles}≠${a.mobiles}`, fax: `${p.faxes}≠${a.faxes}`, email: `${p.emails}≠${a.emails}`, postal: `${p.postalCode}≠${a.postalCode}`, dept: `${p.department}≠${a.department}`, title: `${p.title}≠${a.title}` })[k]).join(' / '));
});
const n = scans.length;
const pct = (x, d = n) => `${(100 * x / d).toFixed(1)}%`;
console.log(`\n=== ${files.length} 枚の連続取り込み（${elapsed.toFixed(0)} 秒、1 枚あたり ${(elapsed / files.length).toFixed(1)} 秒）`);
console.log(`記録: 人物 ${rows.people.length} / 名刺画像 ${scans.length} / 画像ファイル ${rows.images.length}（元画像＋補正画像）`);
console.log(`処理中のまま: ${rows.people.filter((p) => p.status === 'processing').length}  未処理の画像: ${scans.filter((s) => !s.processed).length}`);
console.log(`氏名 ${pct(score.name)} / 会社名 ${pct(score.company)} / 電話 ${pct(score.phone)} / 携帯 ${pct(score.mobile)} / FAX ${pct(score.fax)} / メール ${pct(score.email)} / 郵便番号 ${pct(score.postal)} / 部署 ${pct(score.dept)} / 役職 ${pct(score.title)}`);
console.log(`自動登録 ${pct(auto)} / 要確認 ${pct(review)} / 失敗 ${pct(failed)} / 誤登録（自動登録のうち氏名・会社名が誤り）${wrongAuto} 件 = ${auto ? pct(wrongAuto, auto) : '-'}`);
console.log('\n--- 誤りのあった名刺');
for (const e of errorsByCard) console.log(e);
if (errors.length) console.log('\n--- ページエラー\n' + errors.join('\n'));
await browser.close();
