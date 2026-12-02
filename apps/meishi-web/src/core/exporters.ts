// CSV・vCard 出力

import { toKatakana } from './text';

export interface ExportContact {
  name: string; nameKana: string; company: string; companyKana: string; department: string; title: string;
  industry: string; postalCode: string; address: string;
  phones: string[]; mobiles: string[]; faxes: string[]; emails: string[]; websites: string[];
  tags: string[]; memo: string; others: string[]; createdAt: number; updatedAt: number;
}

export const CSV_HEADER = ['氏名', 'ふりがな', '会社名', '会社名ふりがな', '部署', '役職', '業種', '郵便番号', '住所',
  '電話', '携帯', 'FAX', 'メール', 'Web', 'タグ', 'メモ', 'その他', '登録日', '更新日'];

const csvEscape = (s: string) => (/[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);

function fmtDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Excel で文字化けしないよう UTF-8 BOM 付き・CRLF */
export function exportCSV(contacts: ExportContact[]): string {
  const rows = [CSV_HEADER.join(',')];
  for (const c of contacts) {
    rows.push([c.name, c.nameKana, c.company, c.companyKana, c.department, c.title, c.industry, c.postalCode, c.address,
      c.phones.join(' / '), c.mobiles.join(' / '), c.faxes.join(' / '), c.emails.join(' / '), c.websites.join(' / '),
      c.tags.join(' / '), c.memo, c.others.join(' / '), fmtDate(c.createdAt), fmtDate(c.updatedAt)].map(csvEscape).join(','));
  }
  return '\ufeff' + rows.join('\r\n') + '\r\n';
}

const vEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\;');

/** 「山田 太郎」→［山田, 太郎］。区切りが無ければ全体を姓に入れる（推測で分割しない） */
export function splitName(s: string): [string, string] {
  const parts = s.split(/[ \u3000]+/).filter(Boolean);
  if (parts.length >= 2) {
    if (parts.every((p) => /^[\x00-\x7f]+$/.test(p))) return [parts[parts.length - 1], parts.slice(0, -1).join(' ')];
    return [parts[0], parts.slice(1).join(' ')];
  }
  return [s, ''];
}

export function vcard(c: ExportContact): string {
  const L = ['BEGIN:VCARD', 'VERSION:3.0'];
  const [fam, giv] = splitName(c.name);
  L.push(`N:${vEscape(fam)};${vEscape(giv)};;;`);
  L.push(`FN:${vEscape(c.name || c.company)}`);
  if (c.nameKana) {
    const [kf, kg] = splitName(toKatakana(c.nameKana));
    L.push(`X-PHONETIC-LAST-NAME:${vEscape(kf)}`);
    if (kg) L.push(`X-PHONETIC-FIRST-NAME:${vEscape(kg)}`);
    L.push(`SORT-STRING:${vEscape(c.nameKana)}`);
  }
  if (c.company || c.department) L.push(`ORG:${vEscape(c.company)};${vEscape(c.department)}`);
  if (c.companyKana) L.push(`X-PHONETIC-ORG:${vEscape(c.companyKana)}`);
  if (c.title) L.push(`TITLE:${vEscape(c.title)}`);
  for (const p of c.phones) L.push(`TEL;TYPE=WORK,VOICE:${vEscape(p)}`);
  for (const p of c.mobiles) L.push(`TEL;TYPE=CELL,VOICE:${vEscape(p)}`);
  for (const p of c.faxes) L.push(`TEL;TYPE=WORK,FAX:${vEscape(p)}`);
  for (const e of c.emails) L.push(`EMAIL;TYPE=INTERNET,WORK:${vEscape(e)}`);
  if (c.address || c.postalCode) L.push(`ADR;TYPE=WORK:;;${vEscape(c.address)};;;${vEscape(c.postalCode)};Japan`);
  for (const w of c.websites) L.push(`URL:${vEscape(w)}`);
  const note = [c.memo, c.industry ? `業種: ${c.industry}` : '', c.others.join('\n')].filter(Boolean);
  if (note.length) L.push(`NOTE:${vEscape(note.join('\n'))}`);
  if (c.tags.length) L.push(`CATEGORIES:${c.tags.map(vEscape).join(',')}`);
  L.push('END:VCARD');
  return L.join('\r\n') + '\r\n';
}

export const exportVCF = (contacts: ExportContact[]) => contacts.map(vcard).join('');
