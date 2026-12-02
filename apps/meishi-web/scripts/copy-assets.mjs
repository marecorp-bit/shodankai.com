// 実行時に必要な静的ファイル（ONNX Runtime の wasm、読み推定用辞書）を public/ に配置する。
// 外部 CDN から読み込まず、すべて自分のサイトから配信するため。
import { cpSync, mkdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
mkdirSync(new URL('public/ort/', root), { recursive: true });
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) {
  cpSync(new URL(`node_modules/onnxruntime-web/dist/${f}`, root), new URL(`public/ort/${f}`, root));
}
cpSync(new URL('node_modules/kuromoji/dict/', root), new URL('public/dict/', root), { recursive: true });
console.log('assets copied');
