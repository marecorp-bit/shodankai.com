// 同一人物の重複検知

import { comparisonKey } from './text';
import { looseKey } from './company';
import { domesticDigits } from './parser';

export interface ContactFingerprint { id: string; name: string; company: string; phones: string[]; mobiles: string[]; emails: string[] }
export interface DuplicateMatch { id: string; score: number; reasons: string[]; possibleJobChange: boolean }

export const DUPLICATE_THRESHOLD = 3;

export function findDuplicates(c: ContactFingerprint, existing: ContactFingerprint[]): DuplicateMatch[] {
  const name = comparisonKey(c.name);
  const company = looseKey(c.company);
  const emails = new Set(c.emails.map((e) => e.toLowerCase()));
  const mobiles = new Set(c.mobiles.map(domesticDigits).filter((d) => d.length >= 10));
  const phones = new Set(c.phones.map(domesticDigits).filter((d) => d.length >= 10));
  const out: DuplicateMatch[] = [];
  for (const e of existing) {
    if (e.id === c.id) continue;
    let score = 0;
    const reasons: string[] = [];
    const nameMatch = !!name && comparisonKey(e.name) === name;
    const eCompany = looseKey(e.company);
    const companyMatch = !!company && eCompany === company;
    if (nameMatch) { score += 2; reasons.push('氏名が一致'); }
    if (nameMatch && companyMatch) { score += 2; reasons.push('会社名が一致'); }
    if (e.emails.some((x) => emails.has(x.toLowerCase()))) { score += 4; reasons.push('メールアドレスが一致'); }
    if (e.mobiles.some((x) => mobiles.has(domesticDigits(x)))) { score += 4; reasons.push('携帯番号が一致'); }
    // 代表番号は同僚と共通のことが多いので弱い根拠
    if (e.phones.some((x) => phones.has(domesticDigits(x)))) { score += 1; reasons.push('電話番号が一致'); }
    const jobChange = nameMatch && !companyMatch && !!company && !!eCompany;
    if (jobChange) { score += 1; reasons.push('会社名が異なる（転職・異動の可能性）'); }
    if (score >= DUPLICATE_THRESHOLD) out.push({ id: e.id, score, reasons, possibleJobChange: jobChange });
  }
  return out.sort((a, b) => b.score - a.score);
}
