// 暗号化バックアップ（iOS 版と同じ形式）
//
//   "MEISHIBK" + 版数(1) + ソルト(16) + PBKDF2 反復回数(UInt32)
//   以降 [UInt32 長さ][AES-256-GCM（nonce 12 + 暗号文 + tag 16）] の繰り返し
//
// - 鍵はパスワードから PBKDF2-HMAC-SHA256（60 万回）で導出し、どこにも保存しない
// - 各チャンクの追加認証データに通し番号と最終フラグを入れ、並べ替え・切り詰めを検出する
// - 平文は data.json（全データ）と images/<id>.jpg（画像）のアーカイブ

import { db } from '../db/db';
import { ArchiveWriter, ArchiveReader, Deframer, frame, concat } from '../core/archive';

const MAGIC = new TextEncoder().encode('MEISHIBK');
const VERSION = 1;
const ITERATIONS = 600_000;
const CHUNK = 1 << 20;

export interface Snapshot {
  formatVersion: 1;
  app: 'meishi-web';
  createdAt: number;
  people: unknown[]; companies: unknown[]; industries: unknown[]; tags: unknown[]; scans: unknown[]; history: unknown[];
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function aad(index: number, final: boolean): Uint8Array {
  const b = new Uint8Array(9);
  new DataView(b.buffer).setBigUint64(0, BigInt(index));
  b[8] = final ? 1 : 0;
  return b;
}

/** 1 ファイルあたりの画像の目安（iPhone のメモリに収まる大きさ） */
const VOLUME_BYTES = 150 * 1024 * 1024;

/**
 * 全データと画像を暗号化したファイルにする。
 * 画像が多い場合は約 150MB ごとの複数ファイルに分ける（1 つ目に全データ、残りは画像のみ）。
 */
export async function createBackup(password: string, onProgress?: (ratio: number) => void): Promise<Blob[]> {
  if (password.length < 8) throw new Error('パスワードは8文字以上にしてください。');
  const backupId = crypto.randomUUID();
  const ids = await db.images.toCollection().primaryKeys();
  // 画像をファイルごとに振り分ける
  const volumes: string[][] = [[]];
  let size = 0;
  for (const id of ids) {
    const img = await db.images.get(id);
    const n = img?.blob.size ?? 0;
    if (size + n > VOLUME_BYTES && volumes[volumes.length - 1].length) { volumes.push([]); size = 0; }
    volumes[volumes.length - 1].push(id);
    size += n;
  }
  const snapshot: Snapshot = {
    formatVersion: 1, app: 'meishi-web', createdAt: Date.now(),
    people: await db.people.toArray(), companies: await db.companies.toArray(), industries: await db.industries.toArray(),
    tags: await db.tags.toArray(), scans: await db.scans.toArray(), history: await db.history.toArray(),
  };
  const out: Blob[] = [];
  let done = 0;
  for (let v = 0; v < volumes.length; v++) {
    out.push(await writeVolume(password, async (w) => {
      await w.add('volume.json', new TextEncoder().encode(JSON.stringify({ backupId, index: v + 1, total: volumes.length, images: volumes[v].length })));
      if (v === 0) await w.add('data.json', new TextEncoder().encode(JSON.stringify(snapshot)));
      for (const id of volumes[v]) {
        const img = await db.images.get(id);
        if (img) await w.add(`images/${img.id}.jpg`, new Uint8Array(await img.blob.arrayBuffer()));
        onProgress?.(++done / Math.max(1, ids.length));
      }
    }));
  }
  return out;
}

async function writeVolume(password: string, fill: (w: ArchiveWriter) => Promise<void>): Promise<Blob> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt, ITERATIONS);
  const header = new Uint8Array(MAGIC.length + 1 + 16 + 4);
  header.set(MAGIC); header[MAGIC.length] = VERSION; header.set(salt, MAGIC.length + 1);
  new DataView(header.buffer).setUint32(MAGIC.length + 17, ITERATIONS);
  const parts: BlobPart[] = [header];
  let buffer: Uint8Array[] = [];
  let buffered = 0;
  let index = 0;
  const seal = async (chunk: Uint8Array, final: boolean) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(index, final) as BufferSource }, key, chunk as BufferSource));
    index++;
    parts.push(frame(concat([iv, ct])) as BlobPart);
  };
  const w = new ArchiveWriter(async (d) => {
    buffer.push(d); buffered += d.length;
    while (buffered > CHUNK) {
      const all = concat(buffer);
      await seal(all.slice(0, CHUNK), false);
      const rest = all.slice(CHUNK);
      buffer = [rest]; buffered = rest.length;
    }
  });
  await w.start();
  await fill(w);
  await w.finish();
  await seal(concat(buffer), true);
  return new Blob(parts, { type: 'application/octet-stream' });
}

export interface RestoreData { snapshot: Snapshot; images: Map<string, Blob> }

interface VolumeInfo { backupId: string; index: number; total: number; images: number }

/** 複数ファイルに分かれたバックアップをまとめて復号・検証する（現在のデータは変更しない） */
export async function readBackupFiles(files: Blob[], password: string, onProgress?: (ratio: number) => void): Promise<RestoreData> {
  let snapshot: Snapshot | null = null;
  const images = new Map<string, Blob>();
  const vols: VolumeInfo[] = [];
  for (let i = 0; i < files.length; i++) {
    const r = await readBackup(files[i], password, (x) => onProgress?.((i + x) / files.length));
    if (r.snapshot) snapshot = r.snapshot;
    r.images.forEach((v, k) => images.set(k, v));
    if (r.volume) vols.push(r.volume);
  }
  if (!snapshot) throw new Error('全データを含むファイル（1つ目のファイル）が選ばれていません。');
  if (vols.length) {
    const total = vols[0].total;
    const ids = new Set(vols.map((v) => v.backupId));
    const idx = new Set(vols.map((v) => v.index));
    if (ids.size > 1) throw new Error('別々のバックアップのファイルが混ざっています。');
    if (idx.size !== total) throw new Error(`このバックアップは ${total} 個のファイルに分かれています。すべてのファイルを選んでください（選ばれたのは ${idx.size} 個）。`);
  }
  return { snapshot, images };
}

/** 1 ファイルを復号・検証する */
export async function readBackup(file: Blob, password: string, onProgress?: (ratio: number) => void): Promise<{ snapshot: Snapshot | null; images: Map<string, Blob>; volume: VolumeInfo | null }> {
  const headLen = MAGIC.length + 1 + 16 + 4;
  const head = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
  if (head.length < headLen || !MAGIC.every((b, i) => head[i] === b) || head[MAGIC.length] !== VERSION) throw new Error('名刺帳のバックアップファイルではありません。');
  const salt = head.slice(MAGIC.length + 1, MAGIC.length + 17);
  const iterations = new DataView(head.buffer).getUint32(MAGIC.length + 17);
  const key = await deriveKey(password, salt, iterations);
  const deframer = new Deframer();
  const reader = new ArchiveReader();
  let snapshot: Snapshot | null = null;
  let volume: VolumeInfo | null = null;
  const images = new Map<string, Blob>();
  let index = 0, sawFinal = false;
  const STEP = 4 << 20;
  for (let off = headLen; off < file.size; off += STEP) {
    const data = new Uint8Array(await file.slice(off, Math.min(file.size, off + STEP)).arrayBuffer());
    for (const f of deframer.feed(data)) {
      if (sawFinal) throw new Error('バックアップファイルが壊れています。');
      const iv = f.slice(0, 12), ct = f.slice(12);
      let plain: Uint8Array | null = null;
      for (const final of [false, true]) {
        try {
          plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad(index, final) as BufferSource }, key, ct));
          sawFinal = final;
          break;
        } catch { /* もう一方のフラグで試す */ }
      }
      if (!plain) throw new Error(index === 0 ? 'パスワードが違うか、ファイルが壊れています。' : 'バックアップファイルが壊れています。');
      index++;
      for (const e of reader.feed(plain)) {
        if (e.path === 'data.json') snapshot = JSON.parse(new TextDecoder().decode(e.data));
        else if (e.path === 'volume.json') volume = JSON.parse(new TextDecoder().decode(e.data));
        else if (e.path.startsWith('images/')) images.set(e.path.slice(7).replace(/\.jpg$/, ''), new Blob([e.data as BlobPart], { type: 'image/jpeg' }));
      }
    }
    onProgress?.(Math.min(1, (off + STEP) / file.size));
  }
  if (!sawFinal || deframer.hasRemainder) throw new Error('バックアップファイルが途中で切れています。');
  reader.close();
  return { snapshot, images, volume };
}

/** 検証済みのバックアップで現在のデータを置き換える */
export async function restoreBackup(r: RestoreData) {
  const s = r.snapshot;
  await db.transaction('rw', [db.people, db.companies, db.industries, db.tags, db.scans, db.images, db.history], async () => {
    await Promise.all([db.people.clear(), db.companies.clear(), db.industries.clear(), db.tags.clear(), db.scans.clear(), db.images.clear(), db.history.clear()]);
    await db.industries.bulkAdd(s.industries as never[]);
    await db.companies.bulkAdd(s.companies as never[]);
    await db.tags.bulkAdd(s.tags as never[]);
    await db.people.bulkAdd(s.people as never[]);
    await db.scans.bulkAdd(s.scans as never[]);
    await db.history.bulkAdd(s.history as never[]);
    await db.images.bulkAdd([...r.images].map(([id, blob]) => ({ id, blob })));
  });
}
