// データベース操作（会社のひも付け・派生値の更新・重複検索・削除・整合性チェック）

import { db, uid, DEFAULT_INDUSTRIES, type Person, type Company } from './db';
import { exactKey } from '../core/company';
import { findDuplicates, type DuplicateMatch, type ContactFingerprint } from '../core/duplicate';
import { sortKey, sectionForReading, isKanji, toHiragana, toKatakana } from '../core/text';
import type { ParsedCard } from '../core/parser';
import { emptyCard } from '../core/parser';
import type { ExportContact } from '../core/exporters';
import { estimateReading } from '../ocr/client';

export async function seedIfNeeded() {
  if ((await db.industries.count()) === 0) {
    await db.industries.bulkAdd(DEFAULT_INDUSTRIES.map((name, i) => ({ id: uid(), name, sortOrder: i })));
  }
}

/** 会社名から会社を探す（完全一致キーまたは統合済みの別表記）。無ければ作る。表記揺れは自動で同一視しない。 */
export async function companyForName(raw: string): Promise<Company | null> {
  const name = raw.trim();
  if (!name) return null;
  const key = exactKey(name);
  const found = (await db.companies.where('exactKey').equals(key).first()) ?? (await db.companies.where('aliasKeys').equals(key).first());
  if (found) return found;
  const c: Company = { id: uid(), name, nameKana: '', exactKey: key, aliasKeys: [], memo: '', industryId: null, createdAt: Date.now() };
  await db.companies.add(c);
  return c;
}

/** 人物の会社を会社名に合わせ直し、所属がいなくなった会社を削除する */
export async function relinkCompany(p: Person) {
  const old = p.companyId;
  const c = await companyForName(p.companyName);
  p.companyId = c?.id ?? null;
  if (c && !c.nameKana && p.companyKana) await db.companies.update(c.id, { nameKana: p.companyKana });
  if (old && old !== p.companyId) await removeCompanyIfEmpty(old, p.id);
}

export async function removeCompanyIfEmpty(companyId: string, exceptPersonId?: string) {
  const members = await db.people.where('companyId').equals(companyId).toArray();
  if (members.every((m) => m.id === exceptPersonId)) await db.companies.delete(companyId);
}

/** 並び替えキー・五十音・検索用文字列を更新する（読みが無い漢字の氏名は端末内辞書で読みを推定） */
export async function refreshDerived(p: Person) {
  if (!p.nameKana && [...p.name].some(isKanji)) {
    if (!p.nameKanaEstimate) p.nameKanaEstimate = (await estimateReading(p.name).catch(() => '')) ?? '';
  } else if (p.nameKana) p.nameKanaEstimate = '';
  const reading = p.nameKana || p.nameKanaEstimate;
  p.sortKey = sortKey(reading, p.name);
  p.section = sectionForReading(reading || p.name);
  const company = p.companyId ? await db.companies.get(p.companyId) : undefined;
  const industry = company?.industryId ? await db.industries.get(company.industryId) : undefined;
  const tags = p.tagIds.length ? await db.tags.bulkGet(p.tagIds) : [];
  const digitForms = [...p.phones, ...p.mobiles, ...p.faxes].map((x) => x.replace(/\D/g, ''));
  p.searchText = [p.name, p.nameKana, p.nameKanaEstimate, p.companyName, company?.name ?? '', p.companyKana, p.department, p.title,
    p.postalCode, p.address, p.memo, industry?.name ?? '', ...p.phones, ...p.mobiles, ...p.faxes, ...p.emails, ...p.websites,
    ...p.others, ...tags.filter(Boolean).map((t) => t!.name), ...digitForms].join('\n').toLowerCase();
}

export function matchesQuery(p: Person, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  // スペース区切りは AND 検索。ひらがな・カタカナどちらでもヒット
  return q.split(/\s+/).every((t) => p.searchText.includes(t) || p.searchText.includes(toHiragana(t)) || p.searchText.includes(toKatakana(t)));
}

export function asCard(p: Person): ParsedCard {
  return { ...emptyCard(), name: p.name, nameKana: p.nameKana, company: p.companyName, companyKana: p.companyKana,
    department: p.department, title: p.title, postalCode: p.postalCode, address: p.address, phones: [...p.phones],
    mobiles: [...p.mobiles], faxes: [...p.faxes], emails: [...p.emails], websites: [...p.websites], others: [...p.others] };
}

export function applyCard(p: Person, c: ParsedCard) {
  Object.assign(p, { name: c.name, nameKana: c.nameKana, companyName: c.company, companyKana: c.companyKana, department: c.department,
    title: c.title, postalCode: c.postalCode, address: c.address, phones: c.phones, mobiles: c.mobiles, faxes: c.faxes,
    emails: c.emails, websites: c.websites, others: c.others });
}

/** 項目ごとの差分を修正履歴に残しながら値を更新する */
export async function updateWithHistory(p: Person, c: ParsedCard, source: string) {
  const rec = (field: string, oldValue: string, newValue: string) =>
    db.history.add({ id: uid(), personId: p.id, date: Date.now(), field, oldValue, newValue, source });
  const pairs: [string, keyof Person, string][] = [
    ['氏名', 'name', c.name], ['ふりがな', 'nameKana', c.nameKana], ['会社名', 'companyName', c.company], ['会社名ふりがな', 'companyKana', c.companyKana],
    ['部署', 'department', c.department], ['役職', 'title', c.title], ['郵便番号', 'postalCode', c.postalCode], ['住所', 'address', c.address],
  ];
  for (const [label, key, v] of pairs) {
    const old = p[key] as string;
    if (old !== v) { await rec(label, old, v); (p as unknown as Record<string, unknown>)[key] = v; }
  }
  const lists: [string, keyof Person, string[]][] = [
    ['固定電話', 'phones', c.phones], ['携帯電話', 'mobiles', c.mobiles], ['FAX', 'faxes', c.faxes], ['メール', 'emails', c.emails],
    ['Webサイト', 'websites', c.websites], ['その他', 'others', c.others],
  ];
  for (const [label, key, v] of lists) {
    const cleaned = v.map((x) => x.trim()).filter(Boolean);
    const old = p[key] as string[];
    if (old.join('\n') !== cleaned.join('\n')) { await rec(label, old.join(' / '), cleaned.join(' / ')); (p as unknown as Record<string, unknown>)[key] = cleaned; }
  }
  p.updatedAt = Date.now();
}

export const fingerprint = (p: Person): ContactFingerprint =>
  ({ id: p.id, name: p.name, company: p.companyName, phones: p.phones, mobiles: p.mobiles, emails: p.emails });

export async function duplicatesFor(p: Person): Promise<DuplicateMatch[]> {
  const others = await db.people.where('status').anyOf('registered', 'needsReview').toArray();
  return findDuplicates(fingerprint(p), others.filter((o) => o.id !== p.id).map(fingerprint));
}

/** 人物を削除（画像・修正履歴も） */
export async function deletePerson(id: string) {
  await db.transaction('rw', [db.people, db.scans, db.images, db.history, db.companies], async () => {
    const p = await db.people.get(id);
    const scans = await db.scans.where('personId').equals(id).toArray();
    await db.images.bulkDelete(scans.flatMap((s) => [s.originalImageId, s.processedImageId].filter(Boolean)));
    await db.scans.bulkDelete(scans.map((s) => s.id));
    await db.history.where('personId').equals(id).delete();
    await db.people.delete(id);
    if (p?.companyId) await removeCompanyIfEmpty(p.companyId);
  });
}

export async function deleteAll() {
  await db.transaction('rw', [db.people, db.companies, db.industries, db.tags, db.scans, db.images, db.history], async () => {
    await Promise.all([db.people.clear(), db.companies.clear(), db.industries.clear(), db.tags.clear(), db.scans.clear(), db.images.clear(), db.history.clear()]);
  });
  await seedIfNeeded();
}

export async function exportContact(p: Person): Promise<ExportContact> {
  const company = p.companyId ? await db.companies.get(p.companyId) : undefined;
  const industry = company?.industryId ? await db.industries.get(company.industryId) : undefined;
  const tags = (await db.tags.bulkGet(p.tagIds)).filter(Boolean).map((t) => t!.name);
  return { name: p.name, nameKana: p.nameKana, company: company?.name ?? p.companyName, companyKana: p.companyKana, department: p.department,
    title: p.title, industry: industry?.name ?? '', postalCode: p.postalCode, address: p.address, phones: p.phones, mobiles: p.mobiles,
    faxes: p.faxes, emails: p.emails, websites: p.websites, tags, memo: p.memo, others: p.others, createdAt: p.createdAt, updatedAt: p.updatedAt };
}

export interface IntegrityReport {
  people: number; scans: number; images: number; stuckProcessing: number; missingOriginals: number; missingProcessed: number; orphanImages: number;
}

/** 整合性チェック（連続取り込みテスト用） */
export async function checkIntegrity(queuedPersonIds: Set<string>): Promise<IntegrityReport> {
  const people = await db.people.toArray();
  const scans = await db.scans.toArray();
  const imageIds = new Set(await db.images.toCollection().primaryKeys());
  const referenced = new Set<string>();
  let missingOriginals = 0, missingProcessed = 0;
  for (const s of scans) {
    referenced.add(s.originalImageId); if (s.processedImageId) referenced.add(s.processedImageId);
    if (!imageIds.has(s.originalImageId)) missingOriginals++;
    if (s.processed && s.processedImageId && !imageIds.has(s.processedImageId)) missingProcessed++;
  }
  return {
    people: people.length, scans: scans.length, images: imageIds.size,
    stuckProcessing: people.filter((p) => p.status === 'processing' && !queuedPersonIds.has(p.id)).length,
    missingOriginals, missingProcessed, orphanImages: [...imageIds].filter((i) => !referenced.has(i)).length,
  };
}
