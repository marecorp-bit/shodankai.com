// OCR モデル（PaddleOCR PP-OCRv5 mobile, Apache-2.0）を public/models に取得する。
// ビルド前に 1 回実行する（npm run fetch-models）。アプリ利用時にはこのファイルを自分のサイトから配信する。
import { mkdirSync, existsSync, writeFileSync, statSync } from 'node:fs';

const BASE = 'https://huggingface.co/twmht/ppocr_v5_mobile/resolve/main/';
const FILES = { 'det.onnx': 'det.onnx', 'rec.onnx': 'rec.onnx', 'keys.txt': 'ppocr_keys_ocrv5.txt' };
const DIR = new URL('../public/models/', import.meta.url);
mkdirSync(DIR, { recursive: true });
for (const [name, remote] of Object.entries(FILES)) {
  const dest = new URL(name, DIR);
  if (existsSync(dest) && statSync(dest).size > 1000) { console.log('skip', name); continue; }
  const res = await fetch(BASE + remote);
  if (!res.ok) throw new Error(`${remote}: HTTP ${res.status}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log('fetched', name);
}
