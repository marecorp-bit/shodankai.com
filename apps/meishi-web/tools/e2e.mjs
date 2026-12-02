// ブラウザでの通し確認（Playwright）。偽カメラに名刺の映像を流し、自動撮影 → OCR → 登録 → 一覧 → 詳細 → バックアップを確認する。
// 使い方: npx vite preview --port 4173 & node tools/e2e.mjs <偽カメラ映像.mjpeg> <スクリーンショット出力先>
import { createRequire } from 'node:module';
// Playwright はこの環境に事前インストールされたものを使う（NODE_PATH で解決）
const { chromium } = createRequire(import.meta.url)('playwright');

const [video, out] = process.argv.slice(2);
const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'], acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });
const step = (s) => console.log(`--- ${s}`);

await page.goto('http://localhost:4173/');
await page.waitForSelector('text=スキャンを開始');
await shot('01-home');

step('スキャン');
const t0 = Date.now();
await page.click('text=スキャンを開始');
await page.waitForSelector('video');
let last = '';
for (let i = 0; i < 120; i++) {
  await page.waitForTimeout(1000);
  const counts = await page.$$eval('.counts b', (bs) => bs.map((b) => b.textContent));
  const guide = await page.textContent('.guide').catch(() => '');
  const s = `${counts.join('/')} ${guide}`;
  if (s !== last) { console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s 撮影/処理中/登録/要確認/失敗 = ${s}`); last = s; }
  if (i === 6) await shot('02-scan');
  // 4 枚（1 周分）撮影したらカメラを止め、処理が終わるのを待つ
  if (Number(counts[0]) >= 4) break;
}
await shot('03-scan-4cards');
await page.click('.tab:has-text("ホーム")');
for (let i = 0; i < 120 && (await page.$('.tab .badge')); i++) await page.waitForTimeout(1000);
console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s 処理完了`);

await shot('03-home-after');

step('一覧');
await page.click('.tab:has-text("名刺一覧")');
await page.waitForTimeout(800);
await shot('04-list');
const names = await page.$$eval('.person-row .name', (e) => e.map((x) => x.textContent));
console.log('一覧:', names.join(', '));

step('検索');
await page.fill('input[type=search]', '090');
await page.waitForTimeout(300);
console.log('「090」で検索:', (await page.$$eval('.person-row .name', (e) => e.map((x) => x.textContent))).join(', '));
await page.fill('input[type=search]', '');

step('詳細');
await page.click('.person-row >> nth=0');
await page.waitForTimeout(800);
await shot('05-detail');

step('要確認');
await page.goto('http://localhost:4173/#/review');
await page.waitForTimeout(800);
await shot('06-review');
const review = await page.$$eval('.row', (e) => e.map((x) => x.textContent?.replace(/\s+/g, ' ')).filter(Boolean));
console.log('要確認:', review.join(' | '));

step('重複の解決（既存データを更新）');
await page.click('button.row:has-text("同一人物")');
await page.waitForSelector('text=同一人物の可能性があります');
await shot('06b-review-detail');
await page.click('button:has-text("既存データを更新")');
await page.waitForTimeout(1000);
const countPeople = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open('meishi'); r.onsuccess = () => { const t = r.result.transaction('people').objectStore('people').getAll(); t.onsuccess = () => res(t.result.map((p) => `${p.name}:${p.status}`)); }; }));
console.log('解決後の人物:', (await countPeople()).join(', '));

step('編集（ふりがなと役職を修正）');
await page.goto('http://localhost:4173/#/list');
await page.click('.person-row:has-text("佐藤")');
await page.click('button:has-text("編集")');
await page.waitForSelector('text=ふりがな');
await shot('06c-edit');
await page.fill('label.field:has-text("ふりがな") input', 'さとう はなこ');
await page.fill('label.field:has-text("役職") input', '主任技師');
await page.click('button.btn:has-text("保存")');
await page.waitForTimeout(800);
await page.click('button:has-text("修正履歴")');
console.log('修正履歴:', (await page.$$eval('.row', (e) => e.map((x) => x.textContent))).filter((t) => /変更前/.test(t)).join(' | '));

step('会社一覧');
await page.goto('http://localhost:4173/#/companies');
await page.waitForTimeout(600);
await shot('07-companies');

step('バックアップ');
await page.goto('http://localhost:4173/#/backup');
await page.fill('input[type=password] >> nth=0', 'testpassword1');
await page.fill('input[type=password] >> nth=1', 'testpassword1');
await page.click('button:has-text("バックアップを作成")');
await page.waitForSelector('text=バックアップを作成しました', { timeout: 120000 });
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.row:has-text("meishibackup")')]);
const backupPath = `${out}/backup.meishibackup`;
await dl.saveAs(backupPath);
console.log('バックアップ保存:', backupPath);

step('全削除 → 復元');
page.on('dialog', (d) => d.type() === 'prompt' ? d.accept('削除') : d.accept());
await page.goto('http://localhost:4173/#/settings');
await page.click('text=すべてのデータを削除');
await page.waitForTimeout(800);
const afterWipe = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('meishi'); r.onsuccess = () => { const t = r.result.transaction('people').objectStore('people').count(); t.onsuccess = () => res(t.result); }; }));
console.log('削除後の人物数:', afterWipe);
await page.goto('http://localhost:4173/#/restore');
await page.fill('input[type=password]', 'wrongpassword');
await page.setInputFiles('input[type=file]', backupPath);
await page.click('button:has-text("内容を検証")');
await page.waitForSelector('.banner:has-text("パスワード")', { timeout: 120000 });
console.log('誤ったパスワード:', await page.textContent('.banner'));
await page.fill('input[type=password]', 'testpassword1');
await page.click('button:has-text("内容を検証")');
await page.waitForSelector('text=このバックアップで置き換える', { timeout: 120000 });
await page.click('text=このバックアップで置き換える');
await page.waitForSelector('text=復元しました', { timeout: 60000 });
console.log(await page.textContent('.banner'));
await page.goto('http://localhost:4173/#/accuracy');
await page.waitForTimeout(1500);
await shot('08-accuracy');
console.log('整合性:', (await page.$$eval('.row', (e) => e.map((x) => x.textContent))).filter((t) => /欠損|止まった|人物|画像|データ欠損/.test(t)).join(' | '));

console.log('--- ブラウザのログ（エラー・警告）');
for (const l of logs.filter((l) => /error|warn|pageerror/i.test(l))) console.log(l);
await browser.close();
