// 品質チェック：自動登録／要確認／失敗の判定。
// OCR エンジンの信頼度（ocrConfidence）と独自検証（issues / score）は分けて持つ。

import type { OCRLine } from './types';
import { type ParsedCard, type CardField, FIELD_LABELS, hasCompanyMarker, domesticDigits } from './parser';
import { comparisonKey, isKanji, isAsciiLetter } from './text';
import { prefectures } from './lexicon';
import { isCommonJapaneseKanji } from './jisKanji';

/** 日本語で通常使わない漢字（簡体字など OCR の誤読でよく出るもの） */
const unusualKanji = (s: string) => [...s].filter((c) => /[\u4e00-\u9fff]/.test(c) && !isCommonJapaneseKanji(c));

export type Severity = 'error' | 'warning';
export interface QualityIssue { field?: CardField; message: string; severity: Severity }
export type Verdict = 'autoRegister' | 'needsReview' | 'failed';

export interface QualityReport {
  verdict: Verdict;
  issues: QualityIssue[];
  /** OCR エンジンが返した信頼度の平均（0〜1） */
  ocrConfidence: number;
  /** 独自検証によるスコア（再解析結果の比較用） */
  score: number;
}

export interface QualityPolicy {
  /** 氏名・会社名の OCR 信頼度がこれ未満なら要確認 */
  minKeyFieldConfidence: number;
  /** 会社名が無い名刺も自動登録するか */
  allowMissingCompany: boolean;
}

export const DEFAULT_POLICY: QualityPolicy = { minKeyFieldConfidence: 0.6, allowMissingCompany: false };

const EMAIL_VALID = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$/;
export const isValidEmail = (s: string) => EMAIL_VALID.test(s);

/** 国内電話番号として妥当か（0 始まり 10〜11 桁） */
export function isValidPhone(s: string): boolean {
  const d = domesticDigits(s);
  if (!d.startsWith('0')) return false;
  if (d.startsWith('0120') || d.startsWith('0570')) return d.length === 10;
  if (d.startsWith('0800')) return d.length === 11;
  if (['070', '080', '090', '050', '020'].includes(d.slice(0, 3))) return d.length === 11;
  return d.length === 10;
}

export const isValidPostal = (s: string) => /^\d{3}-\d{4}$/.test(s);

export function assess(card: ParsedCard, lines: OCRLine[], policy: QualityPolicy = DEFAULT_POLICY): QualityReport {
  const issues: QualityIssue[] = [];
  const add = (field: CardField | undefined, message: string, severity: Severity) => issues.push({ field, message, severity });
  const totalChars = lines.reduce((n, l) => n + l.text.replace(/\s/g, '').length, 0);
  const ocrConfidence = lines.length ? lines.reduce((s, l) => s + l.confidence, 0) / lines.length : 0;

  if (!lines.length || totalChars < 6) {
    add(undefined, '文字をほとんど検出できませんでした', 'error');
    return { verdict: 'failed', issues, ocrConfidence, score: -100 };
  }

  // 氏名
  if (!card.name) add('name', '氏名を特定できませんでした', 'error');
  else {
    const core = card.name.replace(/\s/g, '');
    if (/\d|@/.test(core)) add('name', '氏名に数字や記号が含まれています（分類誤りの可能性）', 'error');
    if (hasCompanyMarker(card.name).strong) add('name', '氏名に法人格が含まれています（分類誤りの可能性）', 'error');
    const len = [...core].length;
    if (len < 2 || len > 12) add('name', '氏名の文字数が不自然です', 'error');
    const c = card.confidences.name;
    if (c !== undefined && c < policy.minKeyFieldConfidence) add('name', '氏名の認識信頼度が低いです', 'error');
    if (![...card.name].some(isKanji) && ![...card.name].some(isAsciiLetter)) add('name', '氏名がかなのみです（読み仮名の誤認の可能性）', 'warning');
    const odd = unusualKanji(card.name);
    if (odd.length) add('name', `氏名に日本語で通常使わない文字があります（誤読の可能性）: ${odd.join('')}`, 'error');
  }

  // 会社名
  if (!card.company) add('company', '会社名を特定できませんでした', policy.allowMissingCompany ? 'warning' : 'error');
  else {
    if (card.company.includes('@') || prefectures.some((p) => card.company.startsWith(p))) add('company', '会社名に住所やメールが混入しています', 'error');
    const c = card.confidences.company;
    if (c !== undefined && c < policy.minKeyFieldConfidence) add('company', '会社名の認識信頼度が低いです', 'error');
    if (!hasCompanyMarker(card.company).strong) add('company', '法人格が見つからないため会社名の判定が不確実です', 'warning');
    const odd = unusualKanji(card.company);
    if (odd.length) add('company', `会社名に日本語で通常使わない文字があります（誤読の可能性）: ${odd.join('')}`, 'error');
  }
  if (card.name && comparisonKey(card.name) === comparisonKey(card.company)) add('name', '氏名と会社名が同一です', 'error');

  // 連絡先：欠落は問題にしない。形式不正は警告。
  for (const p of card.phones) if (!isValidPhone(p)) add('phone', `電話番号の桁数が不正です: ${p}`, 'warning');
  for (const p of card.mobiles) if (!isValidPhone(p)) add('mobile', `携帯番号の桁数が不正です: ${p}`, 'warning');
  for (const p of card.faxes) if (!isValidPhone(p)) add('fax', `FAX番号の桁数が不正です: ${p}`, 'warning');
  for (const e of card.emails) if (!isValidEmail(e)) add('email', `メールアドレスの形式が不正です: ${e}`, 'warning');
  if (card.postalCode && !isValidPostal(card.postalCode)) add('postalCode', '郵便番号の形式が不正です', 'warning');
  if (card.address) {
    const hasPref = prefectures.some((p) => card.address.includes(p));
    if (!hasPref && !/[市区町村郡]/.test(card.address)) add('address', '住所に都道府県・市区町村が見つかりません', 'warning');
  }
  // 「xxx.co.jp」のように http/www の無い URL があり、メールが無い場合は @ の読み落としの可能性
  if (!card.emails.length) {
    for (const w of card.websites) {
      if (!/^(https?:\/\/|www\.)/i.test(w)) add('email', `メールアドレスの「@」が読み取れていない可能性があります: ${w}`, 'warning');
    }
  }
  const keyed = [card.name, card.company, card.department, card.title].filter(Boolean);
  if (new Set(keyed).size !== keyed.length) add(undefined, '同じ文字列が複数の項目に分類されています', 'error');
  for (const f of ['phone', 'mobile', 'email'] as CardField[]) {
    const c = card.confidences[f];
    if (c !== undefined && c < policy.minKeyFieldConfidence) add(f, `${FIELD_LABELS[f]}の認識信頼度が低いです`, 'warning');
  }

  const verdict: Verdict = issues.some((i) => i.severity === 'error') ? 'needsReview' : 'autoRegister';
  return { verdict, issues, ocrConfidence, score: score(card, issues, ocrConfidence) };
}

export function score(card: ParsedCard, issues: QualityIssue[], ocrConfidence: number): number {
  let s = 0;
  if (card.name) s += 3;
  if (card.company) s += 3;
  if (card.department) s += 0.5;
  if (card.title) s += 0.5;
  if (card.address) s += 1;
  if (isValidPostal(card.postalCode)) s += 0.5;
  s += (card.phones.filter(isValidPhone).length + card.mobiles.filter(isValidPhone).length) * 0.7;
  s += card.emails.filter(isValidEmail).length * 0.8;
  s -= issues.filter((i) => i.severity === 'error').length * 2.5;
  s -= issues.filter((i) => i.severity === 'warning').length * 0.5;
  return s + ocrConfidence;
}
