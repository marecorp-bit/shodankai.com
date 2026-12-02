// 会社名の表記揺れ判定。自動統合はせず、候補の提示だけを行う。

import { normalizeLine, comparisonKey } from './text';
import { strongCompanyMarkers } from './lexicon';

const ABBREVIATIONS: [string, string][] = [
  ['(株)', '株式会社'], ['(有)', '有限会社'], ['(同)', '合同会社'], ['(資)', '合資会社'], ['(名)', '合名会社'],
  ['(一社)', '一般社団法人'], ['(一財)', '一般財団法人'], ['(公社)', '公益社団法人'], ['(公財)', '公益財団法人'],
  ['(社福)', '社会福祉法人'], ['(医)', '医療法人'], ['(学)', '学校法人'], ['(特非)', '特定非営利活動法人'],
];

/** 確実に同一とみなせる表記の統一キー（略記は統一するが、前株/後株の位置は保持） */
export function exactKey(name: string): string {
  let t = normalizeLine(name);
  for (const [a, f] of ABBREVIATIONS) t = t.split(a).join(f);
  return comparisonKey(t);
}

const FULL_FORMS = strongCompanyMarkers.filter((m) => !m.startsWith('(')).map(comparisonKey).sort((a, b) => b.length - a.length);
const ENGLISH_FORMS = ['co.,ltd.', 'co.,ltd', 'co.ltd.', 'co.ltd', 'corporation', 'corp.', 'inc.', 'inc', 'k.k.', 'llc', 'ltd.', 'limited', 'gmbh'];

/** 法人格を除いた比較キー（前株/後株・英語表記の法人格の違いを吸収） */
export function looseKey(name: string): string {
  let t = exactKey(name);
  for (const f of FULL_FORMS) t = t.split(f).join('');
  for (const e of ENGLISH_FORMS) t = t.split(e).join('');
  return t.replace(/[,.・\-_()]/g, '');
}

/** レーベンシュタイン距離による類似度（0〜1） */
export function similarity(a: string, b: string): number {
  const x = [...a], y = [...b];
  if (!x.length && !y.length) return 1;
  if (!x.length || !y.length) return 0;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[y.length] / Math.max(x.length, y.length);
}

export interface VariantGroup { ids: string[]; reason: string }

/** 同一企業の可能性があるグループ（exactKey が異なるものだけ） */
export function findVariantGroups(companies: { id: string; name: string }[], threshold = 0.8): VariantGroup[] {
  const items = companies.map((c) => ({ ...c, exact: exactKey(c.name), loose: looseKey(c.name) }));
  const parent = new Map(items.map((i) => [i.id, i.id]));
  const reasons = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; return r; };
  const union = (a: string, b: string, reason: string) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    parent.set(rb, ra);
    if (!reasons.has(ra)) reasons.set(ra, reasons.get(rb) ?? reason);
  };
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i], b = items[j];
    if (a.exact === b.exact || !a.loose || !b.loose) continue;
    if (a.loose === b.loose) union(a.id, b.id, '法人格の表記違い');
    else if (Math.min(a.loose.length, b.loose.length) >= 3 && similarity(a.loose, b.loose) >= threshold) union(a.id, b.id, '名称が類似（OCR誤読の可能性）');
  }
  const groups = new Map<string, string[]>();
  for (const it of items) { const r = find(it.id); groups.set(r, [...(groups.get(r) ?? []), it.id]); }
  return [...groups.entries()].filter(([, ids]) => ids.length > 1)
    .map(([r, ids]) => ({ ids, reason: reasons.get(r) ?? '表記揺れの可能性' }))
    .sort((a, b) => b.ids.length - a.ids.length);
}
