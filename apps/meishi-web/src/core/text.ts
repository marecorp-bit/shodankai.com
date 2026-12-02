// 文字列の正規化・かな変換・五十音インデックス

/** 全角英数字・記号を半角に、全角スペースを半角スペースにする（カタカナは全角のまま） */
export function halfWidthAlnum(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xff01 && c <= 0xff5e) out += String.fromCodePoint(c - 0xfee0);
    else if (c === 0x3000) out += ' ';
    else out += ch;
  }
  return out;
}

export function collapseSpaces(s: string): string {
  return s.split(/[ \t　]+/).filter(Boolean).join(' ');
}

/**
 * OCR 特有の誤りの補正。
 * PaddleOCR の多言語モデルは日本語の字形を簡体字で出すことがあるため、名刺に頻出する語を直す。
 */
const GLYPH_FIXES: [RegExp, string][] = [
  // 語単位
  [/传真/g, 'FAX'], [/株式会仕/g, '株式会社'], [/鹿儿岛/g, '鹿児島'],
  // 〒 の誤読（行頭・数字の前）
  [/^[亍丁于干千](?=\s?\d{3}-?\d{4})/g, '〒'],
  // カタカナに挟まれた「エ」「オ」と読める漢字（工・才）は文脈で直す：「サンプルエ業」→「サンプル工業」
  [/エ(?=業|務店|事|場|学|芸|房)/g, '工'],
  [/(?<=[\u30a0-\u30ff])才(?=[\u30a0-\u30ff])/g, 'オ'],
  [/(?<=[\u30a0-\u30ff])力(?=[\u30a0-\u30ff])/g, 'カ'],
  [/(?<=[\u30a0-\u30ff])口(?=[\u30a0-\u30ff])/g, 'ロ'],
  [/(?<=[\u30a0-\u30ff])二(?=[\u30a0-\u30ff])/g, 'ニ'],
  // 漢字に挟まれた長いダッシュは漢数字の「一」（「林—郎」→「林一郎」）
  [/(?<=[\u4e00-\u9fff])[—―–‐](?=[\u4e00-\u9fff])/g, '一'],
  // 文字単位（いずれも日本語では使わない簡体字）
  ...([
    ['带', '帯'], ['电', '電'], ['话', '話'], ['营', '営'], ['业', '業'], ['东', '東'], ['长', '長'],
    ['门', '門'], ['开', '開'], ['发', '発'], ['务', '務'], ['经', '経'], ['边', '辺'], ['滨', '浜'],
    ['图', '図'], ['县', '県'], ['个', '個'], ['实', '実'], ['总', '総'], ['广', '広'], ['关', '関'],
    ['产', '産'], ['设', '設'], ['计', '計'], ['术', '術'], ['网', '網'], ['乡', '郷'], ['邮', '郵'],
    ['编', '編'], ['铁', '鉄'], ['钢', '鋼'], ['银', '銀'], ['马', '馬'], ['鸟', '鳥'], ['桥', '橋'],
    ['泽', '沢'], ['择', '択'], ['历', '歴'], ['儿', '児'], ['岛', '島'], ['为', '為'], ['国', '国'],
    ['说', '説'], ['调', '調'], ['质', '質'], ['种', '種'], ['当', '当'], ['间', '間'], ['问', '問'],
    ['会', '会'], ['馆', '館'], ['饭', '飯'], ['车', '車'], ['轮', '輪'], ['运', '運'], ['输', '輸'],
    ['机', '機'], ['构', '構'], ['织', '織'], ['统', '統'], ['课', '課'], ['筑', '築'], ['购', '購'],
    ['缔', '締'], ['约', '約'], ['线', '線'], ['续', '続'], ['销', '銷'], ['额', '額'], ['顾', '顧'], ['问', '問'], ['讲', '講'], ['认', '認'], ['证', '証'], ['议', '議'], ['选', '選'], ['园', '園'], ['团', '団'], ['医', '医'],
    ['攜', '携'], ['纸', '紙'], ['產', '産'], ['惠', '恵'], ['东', '東'], ['亚', '亜'], ['齐', '斉'], ['龙', '竜'],
    ['乐', '楽'], ['师', '師'], ['时', '時'], ['书', '書'], ['专', '専'], ['业', '業'], ['丰', '豊'], ['厂', '廠'],
  ] as [string, string][])
    .filter(([a, b]) => a !== b)
    .map(([a, b]) => [new RegExp(a, 'g'), b] as [RegExp, string]),
];

const KANJI_DIGITS: Record<string, string> = { '〇': '0', '○': '0', '一': '1', '二': '2', '三': '3', '四': '4', '五': '5', '六': '6', '七': '7', '八': '8', '九': '9' };

/** 縦書きの電話番号など「〇三-一二三四-五六七八」形式の漢数字を算用数字にする（区切りを含み 6 桁以上のときだけ） */
export function kanjiNumeralsToDigits(s: string): string {
  return s.replace(/[〇○一二三四五六七八九][〇○一二三四五六七八九\-－ー‐—]{5,}[〇○一二三四五六七八九]/g, (m) => {
    const kanji = [...m].filter((c) => c in KANJI_DIGITS).length;
    if (kanji < 6 || !/[\-－ー‐—]/.test(m)) return m;
    return [...m].map((c) => KANJI_DIGITS[c] ?? '-').join('');
  });
}

export function fixOCRGlyphs(s: string): string {
  let t = s;
  for (const [re, rep] of GLYPH_FIXES) t = t.replace(re, rep);
  return t;
}

/** 1 行を正規化する */
export function normalizeLine(s: string): string {
  let t = halfWidthAlnum(kanjiNumeralsToDigits(fixOCRGlyphs(s)));
  t = t.replace(/㈱/g, '(株)').replace(/㈲/g, '(有)').replace(/（/g, '(').replace(/）/g, ')');
  return collapseSpaces(t);
}

const DASHES = new Set(['-', '‐', '‑', '‒', '–', '—', '―', '−', 'ー', 'ｰ', '─', '━', '一']);

/** 数字に挟まれたハイフン類（OCR が「ー」「一」と読むものも含む）を "-" に統一 */
export function normalizeDashesBetweenDigits(s: string): string {
  const chars = [...s];
  return chars
    .map((c, i) => {
      if (!DASHES.has(c)) return c;
      const prev = i > 0 && /[0-9 ]/.test(chars[i - 1]);
      const next = i + 1 < chars.length && /[0-9 ]/.test(chars[i + 1]);
      return prev && next ? '-' : c;
    })
    .join('');
}

export const digits = (s: string) => s.replace(/[^0-9]/g, '');

export const isKanji = (c: string) => /[一-鿿㐀-䶿豈-﫿々〆ヵヶ]/.test(c);
export const isHiragana = (c: string) => /[ぁ-ゟ]/.test(c);
export const isKatakana = (c: string) => /[゠-ヿㇰ-ㇿ]/.test(c);
export const isKana = (c: string) => isHiragana(c) || isKatakana(c);
export const isJapanese = (c: string) => isKanji(c) || isKana(c);
export const isAsciiLetter = (c: string) => /[A-Za-z]/.test(c);

export function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

export function toKatakana(s: string): string {
  return s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

/** ひらがな・カタカナだけか（長音・中点・空白は許容） */
export function isKanaOnly(s: string): boolean {
  const t = [...s].filter((c) => !/\s/.test(c) && c !== '・' && c !== 'ー' && c !== '=');
  return t.length > 0 && t.every(isKana);
}

/** 人名・社名でよく使われる異体字 → 通用字（比較用） */
const ITAIJI: Record<string, string> = { '髙': '高', '﨑': '崎', '嵜': '崎', '邊': '辺', '邉': '辺', '齋': '斎', '齊': '斉', '濵': '浜', '濱': '浜', '德': '徳', '槗': '橋', '冨': '富', '桒': '桑', '曻': '昇', '𠮷': '吉', '舘': '館', '廣': '広', '國': '国', '櫻': '桜', '澤': '沢', '眞': '真', '惠': '恵', '藏': '蔵' };

/** 比較用キー（空白除去・半角化・小文字化・カタカナ→ひらがな・異体字の統一） */
export function comparisonKey(s: string): string {
  const t = toHiragana(halfWidthAlnum(s).toLowerCase().replace(/\s/g, ''));
  return [...t].map((c) => ITAIJI[c] ?? c).join('');
}

// ---- 五十音 ----

export const SECTIONS = ['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ'];
export const OTHER_SECTION = '他';
export const ALL_SECTIONS = [...SECTIONS, OTHER_SECTION];

const ROWS: [string, string][] = [
  ['あ', 'ぁあぃいぅうぇえぉおゔ'],
  ['か', 'かがきぎくぐけげこごゕゖ'],
  ['さ', 'さざしじすずせぜそぞ'],
  ['た', 'ただちぢっつづてでとど'],
  ['な', 'なにぬねの'],
  ['は', 'はばぱひびぴふぶぷへべぺほぼぽ'],
  ['ま', 'まみむめも'],
  ['や', 'ゃやゅゆょよ'],
  ['ら', 'らりるれろ'],
  ['わ', 'ゎわゐゑをん'],
];
const SECTION_OF = new Map<string, string>();
for (const [sec, chars] of ROWS) for (const c of chars) SECTION_OF.set(c, sec);

export function sectionForReading(reading: string): string {
  const first = [...toHiragana(reading.trim())][0];
  return (first && SECTION_OF.get(first)) || OTHER_SECTION;
}

/** 並び替えキー。読みが無い・判定できないものは末尾（「他」）に回す */
export function sortKey(reading: string, fallback: string): string {
  const r = toHiragana(reading).replace(/\s/g, '');
  if (r && sectionForReading(r) !== OTHER_SECTION) return r;
  const f = toHiragana(fallback).replace(/\s/g, '');
  if (f && sectionForReading(f) !== OTHER_SECTION) return f;
  return '' + (r || f).toLowerCase();
}
