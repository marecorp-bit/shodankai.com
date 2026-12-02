// 合成した名刺画像（tools/make_cards.py）で、画像処理＋PaddleOCR＋抽出を通しで検証する。
// 実際の名刺での実測ではない点に注意。
import { describe, it, expect, beforeAll } from 'vitest';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { PaddleOCR } from '../ocr/paddle';
import { processCardImage, VARIANT_LABELS } from './processCard';
import { DEFAULT_POLICY } from '../core/quality';
import { detectCard, frameStats, toGray, downscaleGray, type RGBA } from '../vision/image';
import { similarity } from '../core/autocapture';
import { comparisonKey } from '../core/text';

const M = 'public/models/';
const DIR = 'test-fixtures/cards/';
const answers = JSON.parse(readFileSync(DIR + 'answers.json', 'utf8'));
let ocr: PaddleOCR;

async function load(f: string): Promise<RGBA> {
  const { data, info } = await sharp(DIR + f).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
}

beforeAll(async () => {
  const det = await ort.InferenceSession.create(M + 'det.onnx');
  const rec = await ort.InferenceSession.create(M + 'rec.onnx');
  ocr = new PaddleOCR(ort as never, det as never, rec as never, PaddleOCR.parseKeys(readFileSync(M + 'keys.txt', 'utf8')));
});

describe('合成名刺画像の通しテスト', () => {
  it('7 枚の正答率', async () => {
    const score = { name: [0, 0], company: [0, 0], phone: [0, 0], email: [0, 0], auto: [0, 0], wrongAuto: [0, 0] };
    const same = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((x, i) => x === b[i]);
    for (const id of Object.keys(answers)) {
      const img = await load(id + '.jpg');
      const t0 = Date.now();
      const r = await processCardImage(img, (i) => ocr.recognize(i), DEFAULT_POLICY, true, null, (i, b) => ocr.reread(i, b));
      const c = r.chosen.card, a = answers[id];
      const nameOK = comparisonKey(c.name) === comparisonKey(a.name);
      const companyOK = c.company === a.company;
      score.name[0] += +nameOK; score.name[1]++;
      score.company[0] += +companyOK; score.company[1]++;
      if (a.phones || a.mobiles) { score.phone[1]++; score.phone[0] += +(same(c.phones, a.phones ?? []) && same(c.mobiles, a.mobiles ?? [])); }
      if (a.emails) { score.email[1]++; score.email[0] += +same(c.emails, a.emails); }
      const auto = r.chosen.report.verdict === 'autoRegister';
      score.auto[1]++; score.auto[0] += +auto;
      if (auto) { score.wrongAuto[1]++; score.wrongAuto[0] += +(!nameOK || !companyOK); }
      console.log(`[${id}] ${Date.now() - t0}ms ${r.attempts.map((x) => VARIANT_LABELS[x.variant as keyof typeof VARIANT_LABELS] + ':' + x.report.verdict).join(' → ')} 氏名${nameOK ? '○' : '×'} 会社${companyOK ? '○' : '×(' + c.company + ')'}`);
    }
    console.log('正答数', JSON.stringify(score));
    expect(score.name[0]).toBe(score.name[1]);
    expect(score.phone[0]).toBe(score.phone[1]);
    expect(score.company[0]).toBeGreaterThanOrEqual(score.company[1] - 1);
    expect(score.email[0]).toBeGreaterThanOrEqual(score.email[1] - 1);
  });

  it('同じ名刺かどうかの判定（実画像）', async () => {
    const sig = async (f: string) => {
      const g = downscaleGray(toGray(await load(f)), 480);
      const q = detectCard(g, { maxSide: 320 });
      return frameStats(g, q).signature!;
    };
    const std = await sig('standard.jpg'), tilted = await sig('tilted.jpg'), dark = await sig('dark.jpg');
    const others = [await sig('english.jpg'), await sig('multi.jpg'), await sig('small.jpg')];
    console.log('同じ名刺', similarity(std, tilted).toFixed(2), similarity(std, dark).toFixed(2), '別の名刺', others.map((o) => similarity(std, o).toFixed(2)).join(' '));
    expect(similarity(std, tilted)).toBeGreaterThan(0.8);
    expect(similarity(std, dark)).toBeGreaterThan(0.8);
    for (const o of others) expect(similarity(std, o)).toBeLessThan(0.7);
  });

  it('四隅検出（傾き 12°）', async () => {
    expect(detectCard(await load('tilted.jpg'), { maxSide: 480 })).not.toBeNull();
  });
});
