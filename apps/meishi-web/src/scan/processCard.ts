// 1 枚の名刺画像の処理：四隅検出 → 台形補正 → 補正 → OCR → 抽出 → 品質チェック → 必要なら再解析
// OCR 関数を引数で受け取るので、ブラウザ（Web Worker）でも Node（テスト）でも同じ処理を使える。

import type { OCRLine } from '../core/types';
import type { Quad } from '../core/autocapture';
import { evaluate, bestAttempt, crossCheck, type OCRAttempt } from '../core/evaluation';
import { comparisonKey, normalizeLine } from '../core/text';
import type { OCRRect } from '../core/types';
import type { QualityPolicy } from '../core/quality';
import { detectCard, warpQuad, autoLevels, fitSize, rotate, type RGBA } from '../vision/image';

export type Variant = 'standard' | 'highContrast' | 'uncropped' | 'rotate90' | 'rotate270' | 'rotate180';

export const VARIANT_LABELS: Record<Variant, string> = {
  standard: '標準補正', highContrast: '高コントラスト', uncropped: 'トリミングなし',
  rotate90: '右90°回転', rotate270: '左90°回転', rotate180: '180°回転',
};

export interface ProcessResult {
  quad: Quad | null;
  /** 採用した補正画像 */
  processed: RGBA;
  attempts: OCRAttempt[];
  chosen: OCRAttempt;
}

/** 標準補正の結果から「向きが違う」ように見えるか */
function looksSideways(a: OCRAttempt | undefined): boolean {
  if (!a) return true;
  const lines = a.lines.filter((l) => l.text.length >= 2);
  if (lines.length < 3) return true;
  const avg = lines.reduce((s, l) => s + l.confidence, 0) / lines.length;
  const vertical = lines.filter((l) => l.vertical).length / lines.length;
  return avg < 0.7 || vertical > 0.5;
}

export type Reread = (img: RGBA, box: OCRRect) => Promise<string>;

/**
 * 自動登録する前に、氏名・会社名の行だけを切り出し方を変えて読み直し、一致を確かめる。
 * 一致しなければ誤読の可能性があるので、確認をおすすめする警告を付ける。
 */
async function verifyKeyFields(a: OCRAttempt, img: RGBA, reread: Reread): Promise<OCRAttempt> {
  if (a.report.verdict !== 'autoRegister') return a;
  const r: OCRAttempt = { ...a, report: { ...a.report, issues: [...a.report.issues] } };
  for (const [field, label, value] of [['name', '氏名', a.card.name], ['company', '会社名', a.card.company]] as const) {
    if (!value) continue;
    const key = comparisonKey(value);
    // 値を含む行（同じ行の断片に分かれている場合は複数）
    const lines = a.lines.filter((l) => { const k = comparisonKey(normalizeLine(l.text)); return k && key.includes(k); });
    if (!lines.length) continue;
    const reads = await Promise.all(lines.map((l) => reread(img, l.box)));
    const joined = comparisonKey(normalizeLine(reads.join('')));
    // 100 枚の検証で、この照合は誤読を見つけられず正しい名刺を要確認にすることが多かったため、
    // 登録は止めずに「確認をおすすめする項目」として表示する
    if (!joined.includes(key)) {
      r.report.issues.push({ field, message: `${label}を読み直すと「${normalizeLine(reads.join(' '))}」と読めました（確認をおすすめします）`, severity: 'warning' });
    }
  }
  return r;
}

export async function processCardImage(
  original: RGBA,
  ocr: (img: RGBA) => Promise<OCRLine[]>,
  policy: QualityPolicy,
  retry = true,
  hintQuad: Quad | null = null,
  reread?: Reread,
): Promise<ProcessResult> {
  const quad = detectCard(original, { maxSide: 480 }) ?? hintQuad;
  const cropped = quad ? warpQuad(original, quad, 2400) : original;
  const make = (v: Variant): RGBA => {
    switch (v) {
      case 'standard': return autoLevels(fitSize(cropped, 1200, 2000));
      case 'highContrast': return autoLevels(fitSize(cropped, 1600, 2400), 0.03, 0.97, true, 1.4);
      case 'uncropped': return autoLevels(fitSize(original, 1200, 2000));
      case 'rotate90': return rotate(make('standard'), 90);
      case 'rotate270': return rotate(make('standard'), 270);
      case 'rotate180': return rotate(make('standard'), 180);
    }
  };
  // 原因として多い順：薄い文字・暗所 → 輪郭の誤検出 → 向き
  const variants: Variant[] = ['standard'];
  if (retry) {
    variants.push('highContrast');
    if (quad) variants.push('uncropped');
    variants.push('rotate90', 'rotate270', 'rotate180');
  }
  const attempts: OCRAttempt[] = [];
  let best: OCRAttempt | undefined;
  let bestImg: RGBA | undefined;
  for (const v of variants) {
    // 回転は、標準補正で文字がほとんど読めていない（横向きに撮った・縦書き）ときだけ試す。
    // 正しい向きの名刺を回転させると、意味の無い文字列がもっともらしく読めてしまうことがあるため。
    if (v.startsWith('rotate') && !looksSideways(attempts[0])) continue;
    const img = make(v);
    const lines = await ocr(img);
    const a = evaluate(v, lines, policy);
    attempts.push(a);
    if (!best || bestAttempt([best, a]) === a) { best = a; bestImg = img; }
    // 自動登録できる結果が出たら打ち切る（無意味に繰り返さない）。
    // ただし標準補正で連絡先に警告がある場合は、高コントラストを 1 回だけ試して比べる。
    if (a.report.verdict === 'autoRegister') {
      const contactWarn = a.report.issues.some((i) => ['phone', 'mobile', 'fax', 'email', 'postalCode'].includes(i.field ?? ''));
      if (!(v === 'standard' && contactWarn && retry)) break;
    }
    // 氏名・会社名まで取れていれば、残りの条件は試さない
    if (v !== 'standard' && best.card.name && best.card.company) break;
    if (v === 'highContrast' && best.report.verdict === 'autoRegister') break;
  }
  const others = attempts.filter((a) => a !== best && a.report.verdict === 'autoRegister');
  let chosen = crossCheck(best!, others);
  if (reread) chosen = await verifyKeyFields(chosen, bestImg!, reread);
  return { quad, processed: bestImg!, attempts, chosen };
}
