// iOS 版 MeishiCore の単体テストを移植したもの＋Web 版（PaddleOCR）向けの追加分。
// 入力は「OCR が返すと想定した行データ」の合成データ。
import { describe, it, expect } from 'vitest';
import type { OCRLine } from './types';
import { parseCard, mergeCards, emptyCard, splitGlued } from './parser';
import { isValidPhone } from './quality';
import { evaluate, bestAttempt, crossCheck, emptyStats, addToStats, rate } from './evaluation';
import { sectionForReading, sortKey, toHiragana, toKatakana, isKanaOnly, normalizeLine } from './text';
import { exactKey, looseKey, findVariantGroups } from './company';
import { findDuplicates, type ContactFingerprint } from './duplicate';
import { exportCSV, vcard, type ExportContact } from './exporters';
import { ArchiveWriter, ArchiveReader, Deframer, frame, concat } from './archive';
import { AutoCaptureEngine, similarity, type FrameObservation, type Quad } from './autocapture';

const L = (text: string, y: number, h = 0.05, conf = 1, x = 0.08, w = 0.6): OCRLine => ({ text, confidence: conf, box: { x, y, width: w, height: h } });

describe('parser', () => {
  it('標準的な横書き', () => {
    const lines = [
      L('株式会社サンプル商事', 0.06), L('営業本部 第一営業部 課長', 0.25, 0.04), L('山田 太郎', 0.33, 0.11),
      L('やまだ たろう', 0.46, 0.03), L('〒100-0005 東京都千代田区丸の内1-2-3', 0.65, 0.035), L('丸の内サンプルビル 12F', 0.70, 0.035),
      L('TEL 03-1234-5678 FAX 03-1234-5679', 0.76, 0.035), L('携帯 090-1111-2222', 0.81, 0.035),
      L('E-mail: t.yamada@sample.co.jp', 0.86, 0.035), L('https://www.sample.co.jp', 0.91, 0.035),
    ];
    const c = parseCard(lines);
    expect(c.company).toBe('株式会社サンプル商事');
    expect(c.name).toBe('山田 太郎');
    expect(c.nameKana).toBe('やまだ たろう');
    expect(c.department).toBe('営業本部 第一営業部');
    expect(c.title).toBe('課長');
    expect(c.postalCode).toBe('100-0005');
    expect(c.address).toBe('東京都千代田区丸の内1-2-3 丸の内サンプルビル 12F');
    expect(c.phones).toEqual(['03-1234-5678']);
    expect(c.faxes).toEqual(['03-1234-5679']);
    expect(c.mobiles).toEqual(['090-1111-2222']);
    expect(c.emails).toEqual(['t.yamada@sample.co.jp']);
    expect(c.websites).toEqual(['https://www.sample.co.jp']);
    expect(evaluate('t', lines).report.verdict).toBe('autoRegister');
  });

  it('PaddleOCR の出力（空白なし・簡体字・〒→テ）', () => {
    const lines = [
      L('株式会社サンプル商事', 0.34, 0.028), L('営業本部第一営業部課長', 0.415, 0.024), L('山田太郎', 0.438, 0.055),
      L('やまだたろう', 0.491, 0.023), L('テ100-0005東京都千代田区丸の内1-2-3', 0.564, 0.02), L('丸の内サンプルビル12F', 0.584, 0.018),
      L('TEL 03-1234-5678 FAX 03-1234-5679', 0.605, 0.016), L('携带090-1111-2222', 0.622, 0.019), L('E-mai l: t.yamada@sample.co.jp', 0.641, 0.018),
    ];
    const c = parseCard(lines);
    expect(c.company).toBe('株式会社サンプル商事');
    expect(c.name).toBe('山田太郎');
    expect(c.nameKana).toBe('やまだたろう');
    expect(c.title).toBe('課長');
    expect(c.department).toBe('営業本部 第一営業部');
    expect(c.postalCode).toBe('100-0005');
    expect(c.address).toBe('東京都千代田区丸の内1-2-3 丸の内サンプルビル12F');
    expect(c.mobiles).toEqual(['090-1111-2222']);
    expect(c.emails).toEqual(['t.yamada@sample.co.jp']);
    expect(c.others).toEqual([]);
  });

  it('縦書き（漢数字の電話番号）', () => {
    const lines = [
      { ...L('電話〇三-一二三四-五六七八', 0.275, 0.21, 0.85, 0.1, 0.03), vertical: true },
      { ...L('営業部長', 0.301, 0.078, 0.99, 0.3, 0.04), vertical: true },
      { ...L('田中誠', 0.288, 0.147, 1, 0.5, 0.11), vertical: true },
      { ...L('株式会社和風堂', 0.236, 0.167, 1, 0.8, 0.05), vertical: true },
    ];
    const c = parseCard(lines);
    expect(c.company).toBe('株式会社和風堂');
    expect(c.name).toBe('田中誠');
    expect(c.phones).toEqual(['03-1234-5678']);
  });

  it('英語併記', () => {
    const c = parseCard([
      L('ABCテクノロジー株式会社', 0.05), L('ABC Technology Co., Ltd.', 0.11, 0.03), L('代表取締役社長', 0.25, 0.035),
      L('President & CEO', 0.3, 0.03), L('鈴木 一郎', 0.36, 0.1), L('Ichiro Suzuki', 0.48, 0.035), L('大阪府大阪市北区梅田2-4-9', 0.7, 0.03),
      L('Tel: +81-6-1234-5678', 0.78, 0.03), L('Mobile: +81-80-9876-5432', 0.83, 0.03), L('ichiro@abc-tech.com', 0.88, 0.03),
    ]);
    expect(c.company).toBe('ABCテクノロジー株式会社');
    expect(c.name).toBe('鈴木 一郎');
    expect(c.title).toBe('代表取締役社長');
    expect(c.phones).toEqual(['+81-6-1234-5678']);
    expect(c.mobiles).toEqual(['+81-80-9876-5432']);
    expect(c.others).toContain('ABC Technology Co., Ltd.');
    expect(c.others).toContain('Ichiro Suzuki');
    expect(isValidPhone(c.mobiles[0])).toBe(true);
  });

  it('電話・メールが複数', () => {
    const c = parseCard([
      L('(株)ミライ建設', 0.05), L('工事部 主任', 0.2, 0.035), L('佐藤 花子', 0.27, 0.1),
      L('本社 TEL 045-123-4567 / 直通 045-123-4500', 0.7, 0.03), L('FAX 045-123-4568', 0.75, 0.03), L('090-3333-4444', 0.8, 0.03),
      L('sato@mirai-kensetsu.jp / hanako.sato@gmail.com', 0.85, 0.03),
    ]);
    expect(c.company).toBe('(株)ミライ建設');
    expect(c.department).toBe('工事部');
    expect(c.title).toBe('主任');
    expect(c.phones).toEqual(['045-123-4567', '045-123-4500']);
    expect(c.faxes).toEqual(['045-123-4568']);
    expect(c.mobiles).toEqual(['090-3333-4444']);
    expect(c.emails).toEqual(['sato@mirai-kensetsu.jp', 'hanako.sato@gmail.com']);
  });

  it('全角英数字・長い会社名', () => {
    const c = parseCard([
      L('一般社団法人日本中小製造業デジタル化推進協議会', 0.05, 0.035, 1, 0.08, 0.9), L('事務局長', 0.25, 0.035), L('髙橋 健之介', 0.3, 0.09),
      L('ＴＥＬ：０３－５５５５－６６６６', 0.8, 0.03), L('ｔａｋａｈａｓｈｉ＠ｊｍｄ．ｏｒ．ｊｐ', 0.85, 0.03),
    ]);
    expect(c.company).toBe('一般社団法人日本中小製造業デジタル化推進協議会');
    expect(c.name).toBe('髙橋 健之介');
    expect(c.title).toBe('事務局長');
    expect(c.phones).toEqual(['03-5555-6666']);
    expect(c.emails).toEqual(['takahashi@jmd.or.jp']);
  });

  it('役職と氏名が同じ行', () => {
    const c = parseCard([L('株式会社グリーンフーズ', 0.05), L('商品開発部 部長 田中 誠', 0.3, 0.07)]);
    expect(c.name).toBe('田中 誠');
    expect(c.department).toBe('商品開発部');
    expect(c.title).toBe('部長');
  });

  it('「部」で終わる姓を部署と誤認しない', () => {
    const c = parseCard([L('有限会社ほしの', 0.05), L('阿部 真一', 0.3, 0.1), L('営業担当', 0.45, 0.03)]);
    expect(c.name).toBe('阿部 真一');
    expect(c.title).toBe('営業担当');
  });

  it('郵便番号と住所が別の行', () => {
    const c = parseCard([L('株式会社テスト', 0.05), L('伊藤 美咲', 0.3, 0.1), L('〒530-0001', 0.65, 0.03), L('大阪市北区梅田3-1-1 グランフロント 8階', 0.7, 0.03)]);
    expect(c.postalCode).toBe('530-0001');
    expect(c.address).toBe('大阪市北区梅田3-1-1 グランフロント 8階');
  });

  it('会社名と部署が同じ行', () => {
    const c = parseCard([L('株式会社ABC 東京支店', 0.05), L('中村 翔', 0.3, 0.1)]);
    expect(c.company).toBe('株式会社ABC');
    expect(c.department).toBe('東京支店');
  });

  it('〒の誤読（T）', () => {
    const c = parseCard([L('株式会社サンプル', 0.05), L('加藤 大輔', 0.3, 0.1), L('T060-0001 北海道札幌市中央区北1条西2丁目', 0.8, 0.03)]);
    expect(c.postalCode).toBe('060-0001');
    expect(c.address.startsWith('北海道札幌市')).toBe(true);
  });

  it('連結トークンの分解', () => {
    expect(splitGlued('営業本部第一営業部課長')).toEqual(['営業本部', '第一営業部', '課長']);
    expect(splitGlued('部長山田太郎')).toEqual(['部長', '山田太郎']);
    expect(splitGlued('山田太郎')).toEqual(['山田太郎']);
    expect(splitGlued('購買部埼室長')).toEqual(['購買部', '室長']);
    expect(splitGlued('営業部長')).toEqual(['営業部長']);
  });

  it('表裏の統合', () => {
    const front = parseCard([L('株式会社サンプル', 0.05), L('加藤 大輔', 0.3, 0.1)]);
    const back = parseCard([L('Sample Inc.', 0.05), L('Daisuke Kato', 0.3, 0.1), L('kato@sample.jp', 0.8, 0.03), L('TEL 03-1111-2222', 0.85, 0.03)]);
    const m = mergeCards(front, back);
    expect(m.name).toBe('加藤 大輔');
    expect(m.emails).toEqual(['kato@sample.jp']);
    expect(m.phones).toEqual(['03-1111-2222']);
    expect(m.others).toContain('Daisuke Kato');
  });

  it('OCR の崩れ（郵便番号・メール）', () => {
    const c = parseCard([L('株式会社サンプル', 0.05), L('加藤 亮', 0.3, 0.1), L('6786217東京都千代田区丸の内5-5-3', 0.8, 0.03), L('E-mail: ikeda@fu tabajp', 0.9, 0.03)]);
    expect(c.postalCode).toBe('678-6217');
    expect(c.address).toBe('東京都千代田区丸の内5-5-3');
    expect(c.emails).toEqual(['ikeda@futaba.jp']);
    const d = parseCard([L('株式会社サンプル', 0.05), L('加藤 亮', 0.3, 0.1), L('于325-0333愛知県名古屋市中村区名駅4-13-3', 0.8, 0.03), L('inoue@soleil.cojp', 0.9, 0.03)]);
    expect(d.postalCode).toBe('325-0333');
    expect(d.emails).toEqual(['inoue@soleil.co.jp']);
  });

  it('正規化', () => {
    expect(normalizeLine('ＴＥＬ　０３')).toBe('TEL 03');
    expect(normalizeLine('携带')).toBe('携帯');
    expect(normalizeLine('㈱ABC')).toBe('(株)ABC');
  });
});

describe('quality', () => {
  it('会社名なしは要確認', () => {
    const a = evaluate('t', [L('フリーランス デザイナー', 0.2, 0.035), L('小林 さくら', 0.3, 0.1), L('sakura@example.com', 0.8, 0.03)]);
    expect(a.card.name).toBe('小林 さくら');
    expect(a.report.verdict).toBe('needsReview');
  });
  it('電話なしでも自動登録', () => {
    expect(evaluate('t', [L('株式会社サンプル', 0.05), L('加藤 大輔', 0.3, 0.1)]).report.verdict).toBe('autoRegister');
  });
  it('氏名の信頼度が低いと要確認', () => {
    const r = evaluate('t', [L('株式会社サンプル', 0.05), L('加藤 大輔', 0.3, 0.1, 0.1)]).report;
    expect(r.verdict).toBe('needsReview');
    expect(r.issues.some((i) => i.field === 'name' && i.severity === 'error')).toBe(true);
  });
  it('文字なしは失敗', () => {
    expect(evaluate('t', []).report.verdict).toBe('failed');
    expect(evaluate('t', [L('ロゴ', 0.1)]).report.verdict).toBe('failed');
  });
  it('電話の桁数不正は警告のみ', () => {
    const r = evaluate('t', [L('株式会社サンプル', 0.05), L('加藤 大輔', 0.3, 0.1), L('TEL 03-1234-567', 0.8, 0.03)]).report;
    expect(r.verdict).toBe('autoRegister');
    expect(r.issues.some((i) => i.field === 'phone' && i.severity === 'warning')).toBe(true);
  });
  it('電話番号の形式', () => {
    expect(isValidPhone('0120-123-456')).toBe(true);
    expect(isValidPhone('050-1234-5678')).toBe(true);
    expect(isValidPhone('090-1234-567')).toBe(false);
    expect(isValidPhone('(03)1234-5678')).toBe(true);
  });
  it('最良結果の選択と食い違いの検出', () => {
    const bad = evaluate('a', [L('株式会社サンプル', 0.05), L('加藤 大輔', 0.3, 0.1, 0.1)]);
    const good = evaluate('b', [L('株式会社サンプル', 0.05), L('加藤 大輔', 0.3, 0.1)]);
    expect(bestAttempt([bad, good])?.variant).toBe('b');
    const other = evaluate('c', [L('株式会社サンプル', 0.05), L('木村 拓也', 0.3, 0.1)]);
    expect(crossCheck(good, [other]).report.verdict).toBe('needsReview');
  });
});

describe('kana', () => {
  it('五十音', () => {
    expect(sectionForReading('やまだ')).toBe('や');
    expect(sectionForReading('ヤマダ')).toBe('や');
    expect(sectionForReading('がとう')).toBe('か');
    expect(sectionForReading('ぱく')).toBe('は');
    expect(sectionForReading('')).toBe('他');
    expect(sectionForReading('Smith')).toBe('他');
  });
  it('読みが無いものは末尾', () => {
    const k = [sortKey('', '山田'), sortKey('あべ', '阿部'), sortKey('わだ', '和田')];
    expect([...k].sort()).toEqual([k[1], k[2], k[0]]);
  });
  it('変換', () => {
    expect(toHiragana('ヤマダ タロウ')).toBe('やまだ たろう');
    expect(toKatakana('やまだ')).toBe('ヤマダ');
    expect(isKanaOnly('ヤマダ タロウ')).toBe(true);
    expect(isKanaOnly('山田')).toBe(false);
  });
});

describe('company', () => {
  it('表記揺れ', () => {
    expect(exactKey('(株)ABC')).toBe(exactKey('株式会社ＡＢＣ'));
    expect(exactKey('株式会社ABC')).not.toBe(exactKey('ABC株式会社'));
    expect(looseKey('株式会社ABC')).toBe(looseKey('ABC株式会社'));
    expect(looseKey('㈱ABC')).toBe(looseKey('ABC Co., Ltd.'));
  });
  it('グループ', () => {
    const g = findVariantGroups([{ id: 'a', name: '株式会社ABC' }, { id: 'b', name: 'ABC株式会社' }, { id: 'c', name: '(株)ABC' }, { id: 'd', name: '株式会社XYZ' }]);
    expect(g.length).toBe(1);
    expect(new Set(g[0].ids)).toEqual(new Set(['a', 'b', 'c']));
    expect(findVariantGroups([{ id: 'a', name: '株式会社サンプル商事' }, { id: 'b', name: '株式会社サンブル商事' }]).length).toBe(1);
  });
});

describe('duplicate', () => {
  const fp = (name: string, company: string, o: Partial<ContactFingerprint> = {}): ContactFingerprint =>
    ({ id: Math.random().toString(), name, company, phones: [], mobiles: [], emails: [], ...o });
  it('同一人物', () => {
    const m = findDuplicates(fp('山田太郎', '(株)ABC'), [fp('山田 太郎', '株式会社ABC', { emails: ['t@abc.jp'] })]);
    expect(m.length).toBe(1);
    expect(m[0].possibleJobChange).toBe(false);
  });
  it('転職', () => {
    const m = findDuplicates(fp('山田 太郎', '株式会社XYZ', { mobiles: ['09011112222'] }), [fp('山田 太郎', '株式会社ABC', { mobiles: ['090-1111-2222'] })]);
    expect(m[0].possibleJobChange).toBe(true);
  });
  it('代表番号が同じ同僚は重複にしない', () => {
    expect(findDuplicates(fp('佐藤 次郎', '株式会社ABC', { phones: ['03-1234-5678'] }), [fp('山田 太郎', '株式会社ABC', { phones: ['03-1234-5678'] })])).toEqual([]);
  });
});

describe('export', () => {
  const c: ExportContact = { name: '山田 太郎', nameKana: 'やまだ たろう', company: '株式会社ABC', companyKana: '', department: '営業部', title: '課長',
    industry: '', postalCode: '100-0001', address: '東京都千代田区1-1', phones: ['03-1234-5678'], mobiles: ['090-1111-2222'], faxes: [],
    emails: ['t@abc.jp'], websites: [], tags: [], memo: '展示会で交換, 要フォロー', others: [], createdAt: 0, updatedAt: 0 };
  it('CSV', () => {
    const s = exportCSV([c]);
    expect(s.startsWith('﻿氏名,ふりがな,会社名')).toBe(true);
    expect(s).toContain('"展示会で交換, 要フォロー"');
  });
  it('vCard', () => {
    const v = vcard(c);
    expect(v).toContain('N:山田;太郎;;;');
    expect(v).toContain('X-PHONETIC-LAST-NAME:ヤマダ');
    expect(v).toContain('ORG:株式会社ABC;営業部');
    expect(v).toContain('TEL;TYPE=CELL,VOICE:090-1111-2222');
    expect(v).toContain('NOTE:展示会で交換\\, 要フォロー');
  });
});

describe('archive', () => {
  it('少しずつ読み込んでも復元できる', async () => {
    const parts: Uint8Array[] = [];
    const w = new ArchiveWriter((d) => { parts.push(d); });
    const img = Uint8Array.from({ length: 100000 }, (_, i) => i % 251);
    await w.start(); await w.add('data.json', new TextEncoder().encode('{"a":1}')); await w.add('images/x.jpg', img); await w.finish();
    const all = concat(parts);
    const r = new ArchiveReader();
    const got: { path: string; data: Uint8Array }[] = [];
    for (let i = 0; i < all.length; i += 777) got.push(...r.feed(all.slice(i, i + 777)));
    r.close();
    expect(got.map((g) => g.path)).toEqual(['data.json', 'images/x.jpg']);
    expect(got[1].data).toEqual(img);
  });
  it('パスの改ざんを拒否', async () => {
    const parts: Uint8Array[] = [];
    const w = new ArchiveWriter((d) => { parts.push(d); });
    await w.start(); await w.add('../evil', new Uint8Array([1]));
    expect(() => new ArchiveReader().feed(concat(parts))).toThrow();
  });
  it('枠付け', () => {
    const frames = [new Uint8Array([1, 2, 3]), new Uint8Array(), new Uint8Array(5000).fill(9)];
    const joined = concat(frames.map(frame));
    const d = new Deframer();
    const got: Uint8Array[] = [];
    for (let i = 0; i < joined.length; i += 100) got.push(...d.feed(joined.slice(i, i + 100)));
    expect(got).toEqual(frames);
    expect(d.hasRemainder).toBe(false);
  });
});

describe('autocapture', () => {
  const quad: Quad = [{ x: 0.1, y: 0.3 }, { x: 0.9, y: 0.3 }, { x: 0.9, y: 0.7 }, { x: 0.1, y: 0.7 }];
  const sigA = Array.from({ length: 640 }, (_, i) => (i % 7 === 0 ? 50 : 1));
  const sigA2 = sigA.map((v, i) => v + (i % 13 === 0 ? 3 : 0)); // 同じ名刺（少し揺れ）
  const sigB = Array.from({ length: 640 }, (_, i) => (i % 5 === 0 ? 50 : 1)); // 別の名刺
  const f = (t: number, q: Quad | null = null, signature: number[] | null = sigA, brightness = 0.5): FrameObservation => ({ quad: q, brightness, sharpness: 1, signature, t });
  it('類似度', () => {
    expect(similarity(sigA, sigA2)).toBeGreaterThan(0.8);
    expect(similarity(sigA, sigB)).toBeLessThan(0.5);
  });
  it('安定後に 1 回だけ撮影し、外して次の名刺で再び撮影', () => {
    const e = new AutoCaptureEngine();
    const caps: number[] = [];
    let t = 0;
    for (; t < 2; t += 0.1) if (e.process(f(t, quad)).kind === 'capture') { caps.push(t); e.didCapture(t, sigA); }
    expect(caps.length).toBe(1);
    for (; t < 2.6; t += 0.1) e.process(f(t));
    let second = false;
    for (; t < 4; t += 0.1) if (e.process(f(t, quad, sigB)).kind === 'capture') { second = true; break; }
    expect(second).toBe(true);
  });
  it('外さずに別の名刺に差し替えても撮影する', () => {
    const e = new AutoCaptureEngine();
    let t = 0;
    for (; t < 1.5; t += 0.1) if (e.process(f(t, quad)).kind === 'capture') e.didCapture(t, sigA);
    let second = false;
    for (; t < 4; t += 0.1) if (e.process(f(t, quad, sigB)).kind === 'capture') { second = true; break; }
    expect(second).toBe(true);
  });
  it('同じ名刺をかざし直しても撮影しない', () => {
    const e = new AutoCaptureEngine();
    let t = 0;
    for (; t < 1.5; t += 0.1) if (e.process(f(t, quad)).kind === 'capture') e.didCapture(t, sigA);
    for (; t < 2.2; t += 0.1) e.process(f(t));
    let again = false;
    for (; t < 4; t += 0.1) if (e.process(f(t, quad, sigA2)).kind === 'capture') again = true;
    expect(again).toBe(false);
  });
  it('暗いと撮影しない', () => {
    const e = new AutoCaptureEngine();
    let last;
    for (let i = 0; i < 20; i++) { last = e.process(f(i * 0.1, quad, sigA, 0.05)); expect(last.kind).toBe('wait'); }
    expect(last).toEqual({ kind: 'wait', guidance: 'tooDark' });
  });
  it('白い名刺（平均輝度が高い）でも撮影する', () => {
    const e = new AutoCaptureEngine();
    let cap = false;
    for (let i = 0; i < 20; i++) if (e.process(f(i * 0.1, quad, sigA, 0.96)).kind === 'capture') cap = true;
    expect(cap).toBe(true);
  });
  it('一時停止', () => {
    const e = new AutoCaptureEngine();
    e.paused = true;
    for (let i = 0; i < 20; i++) expect(e.process(f(i * 0.1, quad)).kind).toBe('wait');
  });
});

describe('accuracy', () => {
  it('集計', () => {
    const s = emptyStats();
    const ocr = { ...emptyCard(), name: '山田 太郎', company: '株式会社ABC', emails: ['a@b.jp'] };
    addToStats(s, ocr, { ...ocr, company: '株式会社ABD' }, 'autoRegister');
    expect(rate(s.name)).toBe(1);
    expect(rate(s.company)).toBe(0);
    expect(rate(s.email)).toBe(1);
    expect(s.misregistered).toBe(1);
  });
});
