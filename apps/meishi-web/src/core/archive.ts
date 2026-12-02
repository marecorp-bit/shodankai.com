// バックアップ用アーカイブ形式（平文側）。iOS 版と同じ形式。
//   "MSAR1\n" + 繰り返し [UInt32 パス長][パス UTF-8][UInt64 データ長][データ] + 終端 [UInt32 0]
// 暗号化は外側（[UInt32 長さ][AES-GCM 暗号文] の繰り返し）で行う。

export const ARCHIVE_MAGIC = new TextEncoder().encode('MSAR1\n');

function u32(n: number) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; }
function u64(n: number) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; }

export function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export class ArchiveWriter {
  constructor(private sink: (d: Uint8Array) => void | Promise<void>) {}
  async start() { await this.sink(ARCHIVE_MAGIC); }
  async add(path: string, data: Uint8Array) {
    const p = new TextEncoder().encode(path);
    if (!p.length) throw new Error('empty path');
    await this.sink(concat([u32(p.length), p, u64(data.length)]));
    await this.sink(data);
  }
  async finish() { await this.sink(u32(0)); }
}

export class ArchiveReader {
  private buf: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private sawMagic = false;
  finished = false;

  feed(data: Uint8Array): { path: string; data: Uint8Array }[] {
    this.buf = concat([this.buf, data]);
    const out: { path: string; data: Uint8Array }[] = [];
    if (!this.sawMagic) {
      if (this.buf.length < ARCHIVE_MAGIC.length) return out;
      if (!ARCHIVE_MAGIC.every((b, i) => this.buf[i] === b)) throw new Error('バックアップの形式が不正です');
      this.buf = this.buf.slice(ARCHIVE_MAGIC.length);
      this.sawMagic = true;
    }
    while (!this.finished && this.buf.length >= 4) {
      const dv = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
      const pl = dv.getUint32(0);
      if (pl === 0) { this.finished = true; this.buf = this.buf.slice(4); break; }
      if (this.buf.length < 4 + pl + 8) break;
      const dl = Number(dv.getBigUint64(4 + pl));
      if (this.buf.length < 4 + pl + 8 + dl) break;
      const path = new TextDecoder().decode(this.buf.slice(4, 4 + pl));
      if (path.includes('..') || path.startsWith('/')) throw new Error('バックアップ内のパスが不正です');
      out.push({ path, data: this.buf.slice(4 + pl + 8, 4 + pl + 8 + dl) });
      this.buf = this.buf.slice(4 + pl + 8 + dl);
    }
    return out;
  }

  close() { if (!this.finished) throw new Error('バックアップが途中で切れています'); }
}

export const frame = (chunk: Uint8Array) => concat([u32(chunk.length), chunk]);

export class Deframer {
  private buf: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  feed(data: Uint8Array): Uint8Array[] {
    this.buf = concat([this.buf, data]);
    const out: Uint8Array[] = [];
    while (this.buf.length >= 4) {
      const len = new DataView(this.buf.buffer, this.buf.byteOffset, 4).getUint32(0);
      if (this.buf.length < 4 + len) break;
      out.push(this.buf.slice(4, 4 + len));
      this.buf = this.buf.slice(4 + len);
    }
    return out;
  }
  get hasRemainder() { return this.buf.length > 0; }
}
