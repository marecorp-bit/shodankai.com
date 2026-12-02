// OCR の行データ（文字列＋座標＋信頼度）から名刺の項目を抽出する。
//
// 方針:
// - 形式で確実に判定できる項目（メール・URL・電話・郵便番号・住所）を先に取り出す。
// - 残った行を、語彙（法人格・部署・役職）と文字の大きさ・位置関係で分類する。
// - 判別できないものは空欄のままにし、「その他」に原文を残す。推測で補完しない。

import type { OCRLine, OCRRect } from './types';
import * as L from './lexicon';
import { isCommonJapaneseKanji } from './jisKanji';
import { normalizeLine, normalizeDashesBetweenDigits, digits, isKanji, isKana, isJapanese, isKanaOnly } from './text';

export type CardField =
  | 'name' | 'nameKana' | 'company' | 'companyKana' | 'department' | 'title'
  | 'postalCode' | 'address' | 'phone' | 'mobile' | 'fax' | 'email' | 'website' | 'other';

export const FIELD_LABELS: Record<CardField, string> = {
  name: '氏名', nameKana: 'ふりがな', company: '会社名', companyKana: '会社名ふりがな', department: '部署',
  title: '役職', postalCode: '郵便番号', address: '住所', phone: '固定電話', mobile: '携帯電話', fax: 'FAX',
  email: 'メール', website: 'Webサイト', other: 'その他',
};

/** 抽出結果。判別できない項目は空。 */
export interface ParsedCard {
  name: string; nameKana: string; company: string; companyKana: string; department: string; title: string;
  postalCode: string; address: string;
  phones: string[]; mobiles: string[]; faxes: string[]; emails: string[]; websites: string[]; others: string[];
  /** 各項目の元になった行の OCR 信頼度 */
  confidences: Partial<Record<CardField, number>>;
}

export function emptyCard(): ParsedCard {
  return { name: '', nameKana: '', company: '', companyKana: '', department: '', title: '', postalCode: '', address: '',
    phones: [], mobiles: [], faxes: [], emails: [], websites: [], others: [], confidences: {} };
}

export function appendUnique(arr: string[], v: string) {
  const t = v.trim();
  if (t && !arr.includes(t)) arr.push(t);
}

const STRING_FIELDS = ['name', 'nameKana', 'company', 'companyKana', 'department', 'title', 'postalCode', 'address'] as const;
const LIST_FIELDS = ['phones', 'mobiles', 'faxes', 'emails', 'websites', 'others'] as const;

/** 裏面など別の読み取り結果を統合する。既存の値は上書きせず、空欄だけ埋める。 */
export function mergeCards(base: ParsedCard, other: ParsedCard): ParsedCard {
  const r: ParsedCard = JSON.parse(JSON.stringify(base));
  for (const f of STRING_FIELDS) {
    if (!r[f] && other[f]) {
      r[f] = other[f];
      if (other.confidences[f] !== undefined) r.confidences[f] = other.confidences[f];
    } else if (other[f] && other[f] !== r[f]) {
      appendUnique(r.others, other[f]);
    }
  }
  for (const f of LIST_FIELDS) for (const v of other[f]) appendUnique(r[f], v);
  return r;
}

interface WorkLine { text: string; conf: number; box: OCRRect; consumed: boolean }

const EMAIL_RE = /[A-Za-z0-9._%+\-]+\s?@\s?[A-Za-z0-9\-]+(?:\s?\.\s?[A-Za-z0-9\-]+)+/g;
const URL_RE = /(?:https?:\/\/)?(?:www\.)?[A-Za-z0-9][A-Za-z0-9\-]*(?:\.[A-Za-z0-9\-]+)*\.(?:co\.jp|or\.jp|ne\.jp|ac\.jp|go\.jp|lg\.jp|ed\.jp|gr\.jp|com|jp|net|org|biz|info|io|co|tokyo|shop|site|me|us|uk|asia|online|tech|design|ai|app|dev|store|work|link|xyz)(?![A-Za-z0-9\-])(?:\/[^\s]*)?/gi;
const PHONE_RE = /(?<![\d])(?:\+\s?81[\s\-.]?\(?0?\)?[\s\-.]?\d{1,4}|\(?0\d{1,4}\)?)[\s\-.]?\d{1,4}[\s\-.]?\d{3,4}(?![\d])/g;
// 〒 は OCR で「テ」「T」「干」と読まれることがある
const POSTAL_RE = /(?:〒|〶|干|于|亍|テ|T)\s?(\d{3})\s?-\s?(\d{4})(?![\d\-])|〒\s?(\d{3})(\d{4})(?![\d\-])|^(\d{3})-(\d{4})(?![\d\-])|^(\d{3})(\d{4})(?=\s?[\u4e00-\u9fff])/;

function allMatches(re: RegExp, text: string): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

function replaceRanges(text: string, ranges: { start: number; end: number }[]): string {
  let t = text;
  for (const r of [...ranges].sort((a, b) => b.start - a.start)) t = t.slice(0, r.start) + ' ' + t.slice(r.end);
  return t;
}

/** "+81 3-1234-5678" → "0312345678" */
export function domesticDigits(raw: string): string {
  let d = digits(raw);
  if (raw.includes('+') && d.startsWith('81')) {
    d = d.slice(2);
    if (!d.startsWith('0')) d = '0' + d;
  }
  return d;
}

type PhoneKind = 'phone' | 'mobile' | 'fax';

function phoneKinds(prefix: string, number: string): PhoneKind[] {
  const tokens = prefix.toLowerCase().split(/[ :：.．\/／|｜,、()\[\]【】<>]+/).filter(Boolean);
  const tail = tokens.slice(-2);
  const hasFax = tail.some((t) => L.faxLabels.includes(t) || t.endsWith('fax'));
  const hasMobile = tail.some((t) => L.mobileLabels.includes(t) || t.endsWith('携帯'));
  const hasPhone = tail.some((t) => L.phoneLabels.includes(t) || t.endsWith('tel') || t.endsWith('電話'));
  let kinds: PhoneKind[] = [];
  if (hasFax) kinds.push('fax');
  if (hasMobile) kinds.push('mobile');
  if (hasPhone && !hasMobile) kinds.push('phone');
  const d = domesticDigits(number);
  const mobileBand = d.length === 11 && ['070', '080', '090'].includes(d.slice(0, 3));
  if (kinds.length === 0) kinds = [mobileBand ? 'mobile' : 'phone'];
  else if (kinds.length === 1 && kinds[0] === 'phone' && mobileBand) kinds = ['mobile'];
  return kinds;
}

const LABEL_WORDS = new Set([...L.fieldLabels, ...L.phoneLabels, ...L.mobileLabels, ...L.faxLabels, 'tel/fax', 'e', 'url', '(代)', '代', '直通']);

function stripLabels(s: string): string {
  // OCR で「E-mai l」「Mo bile」のように分かれたラベルを戻す
  const fixed = s.replace(/E\s?[-‐]?\s?ma\s?i\s?l/gi, 'e-mail').replace(/Mo\s?bile/gi, 'mobile').replace(/T\s?E\s?L(?=\b|[:：.])/g, 'TEL');
  const kept = fixed.split(' ').filter((tok) => {
    const core = tok.replace(/^[.:：\/／|｜()（）\[\]【】・,、]+|[.:：\/／|｜()（）\[\]【】・,、]+$/g, '');
    if (!core) return false;
    return !LABEL_WORDS.has(core.toLowerCase());
  });
  return kept.join(' ').replace(/^[:：\/／|｜・,、 ]+|[:：\/／|｜・,、 ]+$/g, '');
}

function stripAddressLabel(s: string): string {
  let t = s;
  for (const label of ['本社所在地', '所在地', '住所', 'Address', 'ADDRESS', 'Add']) {
    if (t.startsWith(label)) t = t.slice(label.length).replace(/^[ :：.]+/, '');
  }
  return t;
}

export function hasCompanyMarker(s: string): { strong: boolean; weak: boolean } {
  const strong = L.strongCompanyMarkers.some((m) => s.includes(m));
  const l = s.toLowerCase();
  const english = /[A-Za-z]/.test(s) && L.englishCompanyMarkers.some((m) => {
    const i = l.indexOf(m);
    if (i < 0) return false;
    const before = i === 0 ? ' ' : l[i - 1];
    const after = i + m.length >= l.length ? ' ' : l[i + m.length];
    return !/[a-z]/.test(before) && !/[a-z]/.test(after);
  });
  const weak = L.weakCompanyMarkers.some((m) => s.includes(m));
  return { strong: strong || english, weak };
}

const ADDRESS_DETAIL = /(市|区|郡|町|村).*(\d|[一二三四五六七八九十]+丁目|番地|番|号)/;

/** 住所先頭の都道府県名の 1 文字誤読を直す（例: 大版府→大阪府、続く「大版市」も直す） */
export function fixPrefecture(s: string): string {
  for (const p of L.prefectures) if (s.startsWith(p)) return s;
  const chars = [...s];
  for (const p of L.prefectures) {
    const pc = [...p];
    if (chars.length < pc.length || chars[pc.length - 1] !== pc[pc.length - 1]) continue;
    let diff = 0;
    for (let i = 0; i < pc.length; i++) if (chars[i] !== pc[i]) diff++;
    if (diff === 1 && pc.length >= 3) {
      const wrongStem = chars.slice(0, pc.length - 1).join(''), rightStem = pc.slice(0, -1).join('');
      return p + chars.slice(pc.length).join('').split(wrongStem).join(rightStem);
    }
  }
  return s;
}

function isAddressLike(s: string): boolean {
  if (s.length < 5 || s.includes('@')) return false;
  const startsWithPref = L.prefectures.some((p) => s.startsWith(p) || stripAddressLabel(s).startsWith(p));
  if (startsWithPref) return true;
  if (hasCompanyMarker(s).strong) return false;
  const hasPref = L.prefectures.some((p) => s.includes(p));
  const detail = ADDRESS_DETAIL.test(s);
  if (hasPref && detail) return true;
  return detail && /\d+(-|丁目|番)/.test(s) && /^[^\d]{1,8}(市|区)/.test(s);
}

function isAddressLikeLoose(s: string): boolean {
  if (s.length < 4 || hasCompanyMarker(s).strong) return false;
  return [...s].some(isKanji) && (/\d/.test(s) || /[市区町]$/.test(s));
}

function isBuildingLine(s: string): boolean {
  if (!s || s.length > 40) return false;
  if (/^\d{1,3}\s?(F|階)$/.test(s)) return true;
  return L.buildingWords.some((w) => s.includes(w)) && !L.titles.some((t) => s.endsWith(t));
}

const TITLES_BY_LENGTH = [...L.titles].sort((a, b) => b.length - a.length);

export function isTitleToken(t: string): boolean {
  const core = t.replace(/^[()（）・\/／]+|[()（）・\/／]+$/g, '');
  if (!core || core.length > 20 || /\d/.test(core)) return false;
  const upper = core.toUpperCase();
  return L.titles.some((title) => core === title || upper === title || (core.endsWith(title) && core.length <= title.length + 8 && title.length >= 2));
}

export function isDepartmentToken(t: string): boolean {
  const core = t.replace(/^[()（）・\/／]+|[()（）・\/／]+$/g, '');
  if (core.length < 2 || core.length > 25) return false;
  if (hasCompanyMarker(core).strong) return false;
  for (const suffix of L.departmentSuffixes) {
    if (core.endsWith(suffix) && core.length > suffix.length) {
      if (suffix.length === 1) {
        if (L.departmentWords.some((w) => core.includes(w)) || core.length >= 4 || core.includes('第')) return true;
      } else return true;
    }
  }
  return L.departmentWords.includes(core);
}

export function isJapaneseNameLike(s: string): boolean {
  const core = [...s].filter((c) => !/\s/.test(c) && c !== '・').join('');
  const len = [...core].length;
  if (len < 2 || len > 10) return false;
  if (![...core].every((c) => isJapanese(c) || c === 'ー')) return false;
  const m = hasCompanyMarker(s);
  if (m.strong || m.weak) return false;
  if (isTitleToken(core) || isDepartmentToken(core)) return false;
  if (L.prefectures.some((p) => core.startsWith(p))) return false;
  if (L.buildingWords.some((w) => core.includes(w))) return false;
  return true;
}

function isLatinNameLike(s: string): boolean {
  const words = s.split(' ');
  if (words.length < 2 || words.length > 4 || s.length > 40) return false;
  if (!words.every((w) => /^[A-Z][A-Za-z.\-']*$/.test(w))) return false;
  const lw = s.toLowerCase().split(' ');
  if (L.englishTitleWords.some((t) => lw.includes(t))) return false;
  return !hasCompanyMarker(s).strong;
}

function isEnglishTitleLine(s: string): boolean {
  if (!/^[\x00-\x7f]+$/.test(s) || s.length > 50) return false;
  const words = s.toLowerCase().split(/[^a-z]+/);
  return words.some((w) => L.englishTitleWords.includes(w));
}

/**
 * 空白が抜けて連結されたトークンを分解する（小さい文字では OCR が空白を落とすため）。
 * 例: 「営業本部第一営業部課長」→［営業本部第一営業部, 課長］、「部長山田太郎」→［部長, 山田太郎］
 */
export function splitGlued(token: string): string[] {
  const deptWithSuffix = (t: string) => isDepartmentToken(t) && L.departmentSuffixes.some((x) => t.endsWith(x) && t.length > x.length);
  // 末尾の役職を切り離す（前が「…部」「…課」など語尾付きの部署のときだけ。「営業部長」「営業担当」はそのまま）
  for (const title of TITLES_BY_LENGTH) {
    if (token.endsWith(title) && token.length > title.length) {
      const rest = token.slice(0, -title.length);
      if (deptWithSuffix(rest) && !(isTitleToken(token) && [...rest].length <= 2)) return [...splitGlued(rest), title];
    }
  }
  // 部署と役職の間（全角スペースの位置）に OCR が 1 文字のゴミを入れた場合：「購買部埼室長」→［購買部, 室長］
  for (const title of TITLES_BY_LENGTH) {
    if (token.endsWith(title) && token.length > title.length + 2) {
      const rest = token.slice(0, -title.length);
      const dept = rest.slice(0, -1);
      if (deptWithSuffix(dept) && !deptWithSuffix(rest) && isKanji(rest.slice(-1))) return [...splitGlued(dept), title];
    }
    // 役職の前に 1 文字のゴミ：「阝係長」→「係長」
    if (token.length === title.length + 1 && token.endsWith(title) && !isKana(token[0]) && !isCommonJapaneseKanji(token[0])) return [title];
  }
  if (isTitleToken(token)) return [token];
  // 先頭の役職＋氏名（「部長山田太郎」）
  for (const title of TITLES_BY_LENGTH) {
    if (token.startsWith(title) && token.length > title.length + 1) {
      const rest = token.slice(title.length);
      if (isJapaneseNameLike(rest)) return [title, rest];
    }
  }
  // 部署 + 部署（「営業本部第一営業部」）
  for (const suffix of ['事業本部', '本部', '事業部', '部', '室', '課', 'センター', '支店', '支社']) {
    let i = token.indexOf(suffix);
    while (i > 0) {
      const a = token.slice(0, i + suffix.length), b = token.slice(i + suffix.length);
      if (b && deptWithSuffix(a) && (isDepartmentToken(b) || isTitleToken(b))) return [a, ...splitGlued(b)];
      i = token.indexOf(suffix, i + 1);
    }
  }
  return [token];
}

function tokens(text: string): string[] {
  return text.split(' ').filter(Boolean).flatMap(splitGlued);
}

/**
 * 同じ行にある断片をつなぐ。OCR は大きい文字の「山田　太郎」を「山田」「太郎」に分けて返すことがあるため。
 * @param aspect 画像の幅÷高さ（正規化座標の縦横を揃えるため）
 */
export function mergeRowFragments(lines: OCRLine[], aspect = 91 / 55): OCRLine[] {
  const sorted = [...lines].sort((a, b) => a.box.x - b.box.x);
  const used = new Set<number>();
  const out: OCRLine[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (used.has(i)) continue;
    let cur = { ...sorted[i], box: { ...sorted[i].box } };
    used.add(i);
    if (cur.vertical) { out.push(cur); continue; }
    let merged = true;
    while (merged) {
      merged = false;
      for (let j = 0; j < sorted.length; j++) {
        if (used.has(j) || sorted[j].vertical) continue;
        const n = sorted[j];
        const h = Math.max(cur.box.height, n.box.height);
        const ratio = cur.box.height / n.box.height;
        const dy = Math.abs(cur.box.y + cur.box.height / 2 - (n.box.y + n.box.height / 2));
        const gap = (n.box.x - (cur.box.x + cur.box.width)) * aspect; // 高さと同じ単位
        if (dy < h * 0.35 && ratio > 0.7 && ratio < 1.43 && gap > -h * 0.5 && gap < h * 1.2) {
          const x = Math.min(cur.box.x, n.box.x), y = Math.min(cur.box.y, n.box.y);
          cur = {
            text: cur.text + ' ' + n.text,
            confidence: Math.min(cur.confidence, n.confidence),
            box: { x, y, width: Math.max(cur.box.x + cur.box.width, n.box.x + n.box.width) - x, height: Math.max(cur.box.y + cur.box.height, n.box.y + n.box.height) - y },
          };
          used.add(j);
          merged = true;
        }
      }
    }
    out.push(cur);
  }
  return out;
}

export function parseCard(lines: OCRLine[], aspect = 91 / 55): ParsedCard {
  const card = emptyCard();
  const work: WorkLine[] = mergeRowFragments(lines.filter((l) => !(l.confidence < 0.3 && l.text.trim().length <= 2)), aspect)
    .map((l) => ({ text: normalizeLine(l.text), conf: l.confidence, box: l.box, consumed: false }))
    .filter((l) => l.text)
    .sort((a, b) => {
      const ay = a.box.y + a.box.height / 2, by = b.box.y + b.box.height / 2;
      if (Math.abs(ay - by) < Math.min(a.box.height, b.box.height) * 0.5) return a.box.x - b.box.x;
      return ay - by;
    });
  if (!work.length) return card;
  extractContacts(work, card);
  classifyRemaining(work, card);
  return card;
}

function minConf(card: ParsedCard, f: CardField, c: number) {
  card.confidences[f] = Math.min(card.confidences[f] ?? 1, c);
}

function extractContacts(work: WorkLine[], card: ParsedCard) {
  let expectAddressAfter = -1;
  let lastAddressLine = -1;
  work.forEach((line, i) => {
    let text = line.text.replace(/\(at\)|\[at\]/g, '@');
    const conf = line.conf;

    // メールアドレス内に OCR が入れた空白を除く（「ikeda@fu taba.jp」）
    text = text.replace(/([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+(?: [A-Za-z0-9.\-]+)+)/g, (m) => (/@[A-Za-z0-9.\-]+(?:jp|com|net|org)$/i.test(m.replace(/ /g, '')) ? m.replace(/ /g, '') : m));
    text = text.replace(/@([A-Za-z0-9.\-]+?)\.?(co|ne|or|ac|go|lg|ed|gr)\.?jp\b/g, '@$1.$2.jp');
    // ドメインにドットが 1 つも無い場合、末尾の jp / com の前に補う（「@futabajp」→「@futaba.jp」）
    text = text.replace(/@([A-Za-z0-9\-]{2,}?)(jp|com|net)\b/g, (m, d: string, tld: string) => (d.includes('.') ? m : `@${d}.${tld}`));
    const emails = allMatches(EMAIL_RE, text);
    for (const m of emails) { appendUnique(card.emails, m.text.replace(/\s/g, '')); minConf(card, 'email', conf); }
    text = replaceRanges(text, emails);

    const urls = allMatches(URL_RE, text);
    for (const m of urls) { appendUnique(card.websites, m.text); minConf(card, 'website', conf); }
    text = replaceRanges(text, urls);

    let hadPostal = false;
    const pm = POSTAL_RE.exec(text);
    if (pm) {
      const g = pm.slice(1).filter((x) => x !== undefined);
      // (8 つのグループのうち値があるのは 2 つ)
      if (g.length === 2 && !card.postalCode) {
        card.postalCode = `${g[0]}-${g[1]}`;
        card.confidences.postalCode = conf;
        text = text.slice(0, pm.index) + ' ' + text.slice(pm.index + pm[0].length);
        hadPostal = true;
      }
    }

    text = normalizeDashesBetweenDigits(text);
    const phones = allMatches(PHONE_RE, text);
    let prevEnd = 0;
    for (const m of phones) {
      const kinds = phoneKinds(text.slice(prevEnd, m.start), m.text);
      prevEnd = m.end;
      const raw = m.text.trim();
      const d = domesticDigits(raw);
      if (d.length < 9 || d.length > 12) continue;
      for (const k of kinds) {
        if (k === 'phone') { appendUnique(card.phones, raw); minConf(card, 'phone', conf); }
        if (k === 'mobile') { appendUnique(card.mobiles, raw); minConf(card, 'mobile', conf); }
        if (k === 'fax') { appendUnique(card.faxes, raw); minConf(card, 'fax', conf); }
      }
    }
    text = replaceRanges(text, phones);

    const remainder = fixPrefecture(stripLabels(text.replace(/\s+/g, ' ').trim()));
    if (isAddressLike(remainder) || (expectAddressAfter === i - 1 && isAddressLikeLoose(remainder)) || (hadPostal && isAddressLikeLoose(remainder))) {
      const addr = stripAddressLabel(remainder);
      if (!card.address) { card.address = addr; card.confidences.address = conf; lastAddressLine = i; }
      else if (lastAddressLine === i - 1 && isBuildingLine(addr)) { card.address += ' ' + addr; lastAddressLine = i; }
      else appendUnique(card.others, addr);
      line.consumed = true;
      return;
    }
    if (lastAddressLine === i - 1 && lastAddressLine >= 0 && isBuildingLine(remainder) && !hasCompanyMarker(remainder).strong) {
      card.address += ' ' + remainder;
      lastAddressLine = i;
      line.consumed = true;
      return;
    }
    if (hadPostal && !remainder) expectAddressAfter = i;
    if (!remainder) line.consumed = true;
    else line.text = remainder;
  });
}

function classifyRemaining(work: WorkLine[], card: ParsedCard) {
  const heights = work.map((w) => w.box.height).sort((a, b) => a - b);
  const median = Math.max(heights[Math.floor(heights.length / 2)], 0.0001);
  const departments: string[] = [];
  const titles: string[] = [];
  const others: [number, string][] = [];

  // 1. 会社名
  const open = work.map((_, i) => i).filter((i) => !work[i].consumed);
  const strongIdx = open.filter((i) => hasCompanyMarker(work[i].text).strong);
  const jpStrong = strongIdx.filter((i) => [...work[i].text].some(isJapanese));
  const byHeight = (a: number, b: number) => work[a].box.height - work[b].box.height;
  let companyIndex = (jpStrong.length ? jpStrong : strongIdx).sort(byHeight).pop();
  if (companyIndex === undefined) {
    const weakIdx = open.filter((i) => {
      const t = work[i].text;
      return hasCompanyMarker(t).weak && !isDepartmentToken(t) && !isTitleToken(t) && !isJapaneseNameLikeStrict(t);
    });
    companyIndex = weakIdx.sort(byHeight).pop();
  }
  if (companyIndex !== undefined) {
    const toks = work[companyIndex].text.split(' ').filter(Boolean);
    // 末尾の部署・役職を切り離す（例: 「株式会社ABC 営業部」）
    while (toks.length > 1) {
      const last = toks[toks.length - 1];
      if (hasCompanyMarker(last).strong || !(isTitleToken(last) || isDepartmentToken(last))) break;
      if (isTitleToken(last)) titles.unshift(last); else departments.unshift(last);
      toks.pop();
    }
    card.company = toks.join(' ');
    card.confidences.company = work[companyIndex].conf;
    work[companyIndex].consumed = true;
    for (const i of strongIdx) if (i !== companyIndex) { others.push([i, work[i].text]); work[i].consumed = true; }
  }

  // 2. 氏名（部署・役職を切り離した残りが氏名らしい行のうち、文字が最も大きいもの）
  interface Cand { index: number; name: string; kana?: string; depts: string[]; titles: string[]; score: number }
  const cands: Cand[] = [];
  work.forEach((w, i) => {
    if (w.consumed) return;
    let text = w.text;
    let kana: string | undefined;
    const km = text.match(/\(([ぁ-んァ-ヶー\s]+)\)/);
    if (km) { kana = km[1].trim(); text = text.replace(km[0], ' ').trim(); }
    const toks = tokens(text);
    const d: string[] = [], t: string[] = [];
    while (toks.length > 1 && (isTitleToken(toks[0]) || isDepartmentToken(toks[0]))) {
      const f = toks.shift()!;
      (isTitleToken(f) ? t : d).push(f);
    }
    while (toks.length > 1 && (isTitleToken(toks[toks.length - 1]) || isDepartmentToken(toks[toks.length - 1]))) {
      const l = toks.pop()!;
      (isTitleToken(l) ? t : d).unshift(l);
    }
    const rest = toks.join(' ');
    const hRatio = w.box.height / median;
    if (isJapaneseNameLike(rest)) {
      let score = hRatio * 2;
      if (toks.length === 2) score += 0.6;
      const len = [...rest.replace(/\s/g, '')].length;
      if (len >= 3 && len <= 5) score += 0.4;
      if (![...rest].some(isKanji)) score -= 1.5; // かなのみは読み仮名の可能性
      score += w.conf * 0.3;
      cands.push({ index: i, name: rest, kana, depts: d, titles: t, score });
    } else if (isLatinNameLike(rest)) {
      cands.push({ index: i, name: rest, depts: d, titles: t, score: hRatio * 2 - 2 });
    }
  });
  let nameIndex: number | undefined;
  const best = cands.sort((a, b) => a.score - b.score).pop();
  if (best) {
    card.name = best.name;
    card.confidences.name = work[best.index].conf;
    if (best.kana) { card.nameKana = best.kana; card.confidences.nameKana = work[best.index].conf; }
    departments.push(...best.depts);
    titles.push(...best.titles);
    work[best.index].consumed = true;
    nameIndex = best.index;
  }

  // 3. ふりがな（カナのみの行）
  const dist = (a: number | undefined, i: number) =>
    a === undefined ? Infinity : Math.abs(work[a].box.y + work[a].box.height / 2 - (work[i].box.y + work[i].box.height / 2)) / Math.max(work[a].box.height, 0.0001);
  work.forEach((w, i) => {
    if (w.consumed || !isKanaOnly(w.text) || w.text.replace(/\s/g, '').length > 20) return;
    const dn = dist(nameIndex, i), dc = dist(companyIndex, i);
    if (dn <= 2.5 && dn <= dc && !card.nameKana && !isKanaOnly(card.name)) {
      card.nameKana = w.text; card.confidences.nameKana = w.conf; w.consumed = true;
    } else if (dc <= 2.5 && !card.companyKana) {
      card.companyKana = w.text; card.confidences.companyKana = w.conf; w.consumed = true;
    }
  });

  // 4. 残り：部署・役職だけで構成されていれば割り当て、それ以外は「その他」
  work.forEach((w, i) => {
    if (w.consumed) return;
    const toks = tokens(w.text);
    if (toks.length && toks.every((t) => isTitleToken(t) || isDepartmentToken(t))) {
      for (const t of toks) (isTitleToken(t) ? titles : departments).push(t);
    } else if (!card.title && !titles.length && isEnglishTitleLine(w.text)) {
      titles.push(w.text);
    } else {
      others.push([i, w.text]);
    }
    w.consumed = true;
  });

  card.department = departments.join(' ');
  card.title = titles.join(' ');
  for (const [, o] of others.sort((a, b) => a[0] - b[0])) appendUnique(card.others, o);
}

/** 弱い会社名候補から人名を除くための判定（2〜4文字の漢字のみなど） */
function isJapaneseNameLikeStrict(s: string): boolean {
  return /^[一-鿿々]{2,4}(\s[一-鿿々]{1,4})?$/.test(s) && !L.weakCompanyMarkers.some((m) => s.endsWith(m));
}

