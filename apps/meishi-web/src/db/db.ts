// 端末内データベース（IndexedDB）。名刺データ・画像はすべてこの iPhone のブラウザ内に保存し、外部に送らない。
// 画像は人物データとは別のテーブルに Blob として保存する（一覧表示で画像を読み込まないため）。

import Dexie, { type Table } from 'dexie';
import type { ParsedCard } from '../core/parser';
import type { QualityIssue, Verdict } from '../core/quality';
import type { CardSide, OCRLine } from '../core/types';

export type CardStatus = 'processing' | 'registered' | 'needsReview' | 'failed';

export const STATUS_LABEL: Record<CardStatus, string> = {
  processing: '処理中', registered: '登録済み', needsReview: '要確認', failed: '読み取り失敗',
};

export interface Person {
  id: string;
  name: string;
  /** 確定したふりがな（名刺に記載、または利用者が入力・確定したもの） */
  nameKana: string;
  /** 端末内の辞書で推定した読み（未確定。並び替えにだけ使う） */
  nameKanaEstimate: string;
  /** 名刺に記載された会社名（原文） */
  companyName: string;
  companyKana: string;
  department: string;
  title: string;
  postalCode: string;
  address: string;
  phones: string[];
  mobiles: string[];
  faxes: string[];
  emails: string[];
  websites: string[];
  others: string[];
  memo: string;
  status: CardStatus;
  /** 初回の自動判定（精度レポート用） */
  initialVerdict: Verdict | '';
  issues: QualityIssue[];
  duplicateCandidateIds: string[];
  /** OCR が抽出した直後の値（修正との比較で精度を測る） */
  ocrSnapshot: ParsedCard | null;
  /** 利用者が内容を確認済みか */
  verified: boolean;
  companyId: string | null;
  tagIds: string[];
  createdAt: number;
  updatedAt: number;
  // 検索・並び替え用の派生値
  sortKey: string;
  section: string;
  searchText: string;
}

export interface Company {
  id: string;
  name: string;
  nameKana: string;
  exactKey: string;
  /** 統合した別表記の exactKey */
  aliasKeys: string[];
  memo: string;
  industryId: string | null;
  createdAt: number;
}

export interface Industry { id: string; name: string; sortOrder: number }
export interface Tag { id: string; name: string }

/** 名刺 1 面分の画像と OCR 結果 */
export interface CardScan {
  id: string;
  personId: string;
  side: CardSide;
  /** 撮影したままの画像（images テーブルの ID） */
  originalImageId: string;
  /** 補正後の画像 */
  processedImageId: string;
  ocrText: string;
  ocrLines: OCRLine[];
  parsed: ParsedCard | null;
  attemptSummary: string;
  ocrConfidence: number;
  processed: 0 | 1;
  /** 撮影時に検出した四隅（正規化座標） */
  hintQuad: { x: number; y: number }[] | null;
  createdAt: number;
}

export interface StoredImage { id: string; blob: Blob }

export interface EditRecord {
  id: string;
  personId: string;
  date: number;
  field: string;
  oldValue: string;
  newValue: string;
  source: string;
}

export class MeishiDB extends Dexie {
  people!: Table<Person, string>;
  companies!: Table<Company, string>;
  industries!: Table<Industry, string>;
  tags!: Table<Tag, string>;
  scans!: Table<CardScan, string>;
  images!: Table<StoredImage, string>;
  history!: Table<EditRecord, string>;

  constructor() {
    super('meishi');
    this.version(1).stores({
      people: 'id, status, sortKey, companyId, createdAt, *tagIds',
      companies: 'id, exactKey, *aliasKeys, industryId',
      industries: 'id, sortOrder',
      tags: 'id, &name',
      scans: 'id, personId, processed, createdAt',
      images: 'id',
      history: 'id, personId, date',
    });
  }
}

export const db = new MeishiDB();

export const DEFAULT_INDUSTRIES = ['製造業', '食品', '卸売業', '小売業', 'IT・システム', '建設業', '不動産', '金融', 'サービス業', 'その他'];

export const uid = () => crypto.randomUUID();

export function newPerson(): Person {
  const now = Date.now();
  return {
    id: uid(), name: '', nameKana: '', nameKanaEstimate: '', companyName: '', companyKana: '', department: '', title: '',
    postalCode: '', address: '', phones: [], mobiles: [], faxes: [], emails: [], websites: [], others: [], memo: '',
    status: 'processing', initialVerdict: '', issues: [], duplicateCandidateIds: [], ocrSnapshot: null, verified: false,
    companyId: null, tagIds: [], createdAt: now, updatedAt: now, sortKey: '', section: '他', searchText: '',
  };
}
