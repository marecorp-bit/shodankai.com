import { it } from 'vitest';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { PaddleOCR } from './paddle';
import { detectCard, warpQuad, autoLevels, fitSize } from '../vision/image';
const M = 'public/models/';
// OCR の生の出力を確認するための補助テスト（IMGS=画像1,画像2 を指定したときだけ実行）
it.skipIf(!process.env.IMGS)('OCR の生の出力', async () => {
  const ocr = new PaddleOCR(ort as never, await ort.InferenceSession.create(M + 'det.onnx') as never, await ort.InferenceSession.create(M + 'rec.onnx') as never, PaddleOCR.parseKeys(readFileSync(M + 'keys.txt', 'utf8')));
  for (const f of (process.env.IMGS ?? '').split(',')) {
    const { data, info } = await sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const img = { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
    const q = detectCard(img, { maxSide: 480 });
    const w = autoLevels(fitSize(q ? warpQuad(img, q) : img, 1200, 2000));
    console.log('==', f.split('/').pop(), 'quad', !!q, w.width, w.height);
    for (const l of await ocr.recognize(w)) console.log(l.confidence.toFixed(2), l.box.y.toFixed(3), l.box.height.toFixed(3), JSON.stringify(l.text));
  }
}, 300000);
