// 自動撮影の判定（カメラ非依存なので単体テストできる）

export interface Point { x: number; y: number }
/** 正規化座標の四角形（名刺の四隅：左上・右上・右下・左下） */
export type Quad = [Point, Point, Point, Point];

export function quadArea(q: Quad): number {
  let s = 0;
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; s += q[i].x * q[j].y - q[j].x * q[i].y; }
  return Math.abs(s) / 2;
}
export function quadDistance(a: Quad, b: Quad): number {
  return a.reduce((s, p, i) => s + Math.hypot(p.x - b[i].x, p.y - b[i].y), 0) / 4;
}
export function quadInside(q: Quad, margin: number): boolean {
  return q.every((p) => p.x >= margin && p.x <= 1 - margin && p.y >= margin && p.y <= 1 - margin);
}

export interface FrameObservation {
  quad: Quad | null;
  /** 平均輝度 0〜1 */
  brightness: number;
  /** 名刺領域の鮮鋭度（正規化済み） */
  sharpness: number;
  /** 名刺領域の 64bit 知覚ハッシュ（16 進文字列） */
  hash: string | null;
  /** 秒 */
  t: number;
}

export interface AutoCaptureConfig {
  edgeMargin: number; minArea: number; maxMovement: number; stableDuration: number;
  minBrightness: number; maxBrightness: number; minSharpness: number; cooldown: number;
  sameCardHamming: number; removalDuration: number;
}

export const DEFAULT_CAPTURE_CONFIG: AutoCaptureConfig = {
  edgeMargin: 0.01, minArea: 0.12, maxMovement: 0.015, stableDuration: 0.6,
  minBrightness: 0.16, maxBrightness: 0.95, minSharpness: 0.12, cooldown: 1.2,
  sameCardHamming: 10, removalDuration: 0.4,
};

export type Guidance =
  | 'searching' | 'moveCloser' | 'fitInFrame' | 'tooDark' | 'tooBright' | 'focusing'
  | 'holdStill' | 'capturing' | 'sameCard' | 'cooldown' | 'paused';

export const GUIDANCE_TEXT: Record<Guidance, string> = {
  searching: '名刺をかざしてください',
  moveCloser: 'もう少し近づけてください',
  fitInFrame: '名刺全体を枠に入れてください',
  tooDark: '暗すぎます。明るい場所で撮影してください',
  tooBright: '反射しています。角度を変えてください',
  focusing: 'ピントを合わせています',
  holdStill: 'そのまま動かさないでください',
  capturing: '撮影します',
  sameCard: '撮影済みです。次の名刺をかざしてください',
  cooldown: '処理中…次の名刺を準備してください',
  paused: '一時停止中',
};

export type Decision = { kind: 'wait'; guidance: Guidance } | { kind: 'capture' };

export function hamming(a: string, b: string): number {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/** 8x9 の輝度値（72 個）から dHash を計算 */
export function dHash(px: ArrayLike<number>): string {
  let h = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    h <<= 1n;
    if (px[y * 9 + x] > px[y * 9 + x + 1]) h |= 1n;
  }
  return h.toString(16).padStart(16, '0');
}

/** 自動撮影の状態機械 */
export class AutoCaptureEngine {
  paused = false;
  private stableSince: number | null = null;
  private lastQuad: Quad | null = null;
  private lastCaptureTime = -Infinity;
  private lastCaptureHash: string | null = null;
  private awaitingRemoval = false;
  private missingSince: number | null = null;

  constructor(public config: AutoCaptureConfig = DEFAULT_CAPTURE_CONFIG) {}

  process(f: FrameObservation): Decision {
    const c = this.config;
    const wait = (g: Guidance): Decision => ({ kind: 'wait', guidance: g });
    if (this.paused) { this.stableSince = null; return wait('paused'); }
    const quad = f.quad;
    if (!quad) {
      this.stableSince = null; this.lastQuad = null;
      if (this.awaitingRemoval) {
        if (this.missingSince === null) this.missingSince = f.t;
        if (f.t - this.missingSince >= c.removalDuration) this.awaitingRemoval = false;
      }
      return wait(this.awaitingRemoval ? 'sameCard' : 'searching');
    }
    this.missingSince = null;
    if (f.t - this.lastCaptureTime < c.cooldown) { this.lastQuad = quad; return wait('cooldown'); }
    // 同じ名刺の再撮影防止：一度外すか、内容が十分変わるまで待つ
    if (this.awaitingRemoval) {
      if (f.hash && this.lastCaptureHash && hamming(f.hash, this.lastCaptureHash) > c.sameCardHamming * 2) this.awaitingRemoval = false;
      else { this.lastQuad = quad; return wait('sameCard'); }
    }
    const reset = (g: Guidance) => { this.stableSince = null; this.lastQuad = quad; return wait(g); };
    if (quadArea(quad) < c.minArea) return reset('moveCloser');
    if (!quadInside(quad, c.edgeMargin)) return reset('fitInFrame');
    if (f.brightness < c.minBrightness) return reset('tooDark');
    if (f.brightness > c.maxBrightness) return reset('tooBright');
    const moved = this.lastQuad ? quadDistance(quad, this.lastQuad) : Infinity;
    this.lastQuad = quad;
    if (moved > c.maxMovement) { this.stableSince = f.t; return wait('holdStill'); }
    if (f.sharpness < c.minSharpness) return wait('focusing');
    if (this.stableSince === null) this.stableSince = f.t;
    if (f.t - this.stableSince < c.stableDuration) return wait('holdStill');
    if (f.hash && this.lastCaptureHash && hamming(f.hash, this.lastCaptureHash) <= c.sameCardHamming) {
      this.awaitingRemoval = true;
      return wait('sameCard');
    }
    return { kind: 'capture' };
  }

  /** 撮影したことを記録（手動撮影でも呼ぶ） */
  didCapture(t: number, hash: string | null) {
    this.lastCaptureTime = t;
    this.lastCaptureHash = hash;
    this.awaitingRemoval = true;
    this.stableSince = null;
    this.missingSince = null;
  }
}
