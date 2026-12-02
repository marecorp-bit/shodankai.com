// OCR 試行の評価・比較、精度集計

import type { OCRLine } from './types';
import { parseCard, type ParsedCard, type CardField, FIELD_LABELS, domesticDigits } from './parser';
import { assess, type QualityReport, type QualityPolicy, type Verdict, DEFAULT_POLICY } from './quality';
import { comparisonKey } from './text';
import { similarity } from './company';

export interface OCRAttempt { variant: string; lines: OCRLine[]; card: ParsedCard; report: QualityReport }

export function evaluate(variant: string, lines: OCRLine[], policy: QualityPolicy = DEFAULT_POLICY): OCRAttempt {
  const card = parseCard(lines);
  return { variant, lines, card, report: assess(card, lines, policy) };
}

const rank = (v: Verdict) => (v === 'autoRegister' ? 2 : v === 'needsReview' ? 1 : 0);

/** 自動登録可能な結果を優先し、その中でスコアが最も高いもの */
export function bestAttempt(attempts: OCRAttempt[]): OCRAttempt | undefined {
  return [...attempts].sort((a, b) => rank(a.report.verdict) - rank(b.report.verdict) || a.report.score - b.report.score).pop();
}

/** 別条件の結果と氏名・会社名が食い違う場合は要確認にする（誤認識を無警告で登録しない） */
export function crossCheck(chosen: OCRAttempt, others: OCRAttempt[]): OCRAttempt {
  const r: OCRAttempt = { ...chosen, report: { ...chosen.report, issues: [...chosen.report.issues] } };
  for (const o of others) {
    if (o.report.verdict === 'failed') continue;
    for (const [field, a, b] of [['name', chosen.card.name, o.card.name], ['company', chosen.card.company, o.card.company]] as [CardField, string, string][]) {
      if (!a || !b) continue;
      const ka = comparisonKey(a), kb = comparisonKey(b);
      if (ka !== kb && similarity(ka, kb) < 0.5) {
        r.report.issues.push({ field, message: `再解析で${FIELD_LABELS[field]}が一致しません（${b}）`, severity: 'error' });
        r.report.verdict = 'needsReview';
      }
    }
  }
  return r;
}

export interface FieldStat { correct: number; total: number }
export const rate = (s: FieldStat) => (s.total ? s.correct / s.total : null);

export interface AccuracyStats {
  name: FieldStat; company: FieldStat; phone: FieldStat; email: FieldStat; classification: FieldStat;
  scanned: number; autoRegistered: number; needsReview: number; failed: number;
  /** 自動登録されたが、氏名か会社名が修正された件数 */
  misregistered: number; autoRegisteredVerified: number;
}

export function emptyStats(): AccuracyStats {
  const f = () => ({ correct: 0, total: 0 });
  return { name: f(), company: f(), phone: f(), email: f(), classification: f(), scanned: 0, autoRegistered: 0, needsReview: 0, failed: 0, misregistered: 0, autoRegisteredVerified: 0 };
}

/** OCR 抽出値と、利用者が確認した最終値を比較して集計する */
export function addToStats(s: AccuracyStats, ocr: ParsedCard, confirmed: ParsedCard, initialVerdict: Verdict | '') {
  const cmp = (st: FieldStat, a: string, b: string) => {
    if (!a && !b) return true;
    st.total++;
    const ok = comparisonKey(a) === comparisonKey(b);
    if (ok) st.correct++;
    return ok;
  };
  const cmpSet = (st: FieldStat, a: string[], b: string[], dig: boolean) => {
    if (!a.length && !b.length) return;
    st.total++;
    const norm = (x: string) => (dig ? domesticDigits(x) : x.toLowerCase());
    const sa = new Set(a.map(norm)), sb = new Set(b.map(norm));
    if (sa.size === sb.size && [...sa].every((x) => sb.has(x))) st.correct++;
  };
  const nameOK = cmp(s.name, ocr.name, confirmed.name);
  const companyOK = cmp(s.company, ocr.company, confirmed.company);
  cmpSet(s.phone, [...ocr.phones, ...ocr.mobiles], [...confirmed.phones, ...confirmed.mobiles], true);
  cmpSet(s.email, ocr.emails, confirmed.emails, false);
  for (const [a, b] of [[ocr.name, confirmed.name], [ocr.company, confirmed.company], [ocr.department, confirmed.department],
    [ocr.title, confirmed.title], [ocr.address, confirmed.address], [ocr.postalCode, confirmed.postalCode], [ocr.nameKana, confirmed.nameKana]]) {
    cmp(s.classification, a, b);
  }
  if (initialVerdict === 'autoRegister') {
    s.autoRegisteredVerified++;
    if (!nameOK || !companyOK) s.misregistered++;
  }
}
