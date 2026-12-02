// PaddleOCR (PP-OCRv5 mobile) を ONNX Runtime で実行する OCR エンジン。
// すべて端末（ブラウザ）内で処理し、画像を外部へ送信しない。
//
// 処理: 文字領域の検出（DB 法）→ 行ごとに切り出し → 文字認識（CTC）
// ブラウザでは onnxruntime-web、テストでは onnxruntime-node を注入して同じコードを使う。

import type { OCRLine } from '../core/types';

export interface RGBAImage {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

// onnxruntime-web / onnxruntime-node 共通で使う最小限の型
export interface OrtTensor { data: unknown; dims: readonly number[] }
export interface OrtSession {
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  inputNames: readonly string[];
  outputNames: readonly string[];
}
export interface OrtLike {
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => OrtTensor;
}

export interface PaddleOptions {
  /** 検出時の長辺の上限（px）。大きいほど小さい文字に強いが遅い */
  detLimitSide?: number;
  /** 文字らしさの二値化しきい値 */
  detThresh?: number;
  /** 領域の平均スコアのしきい値 */
  boxThresh?: number;
  /** 領域の拡張率 */
  unclipRatio?: number;
}

const REC_HEIGHT = 48;

export class PaddleOCR {
  constructor(
    private ort: OrtLike,
    private det: OrtSession,
    private rec: OrtSession,
    private keys: string[],
    private opts: Required<PaddleOptions> = { detLimitSide: 1280, detThresh: 0.3, boxThresh: 0.55, unclipRatio: 1.6 },
  ) {}

  /** keys.txt の内容から文字表を作る（先頭に blank、末尾に半角スペース） */
  static parseKeys(text: string): string[] {
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return ['', ...lines.map((l) => l.replace(/\r$/, '')), ' '];
  }

  async recognize(img: RGBAImage): Promise<OCRLine[]> {
    const boxes = await this.detect(img);
    const lines: OCRLine[] = [];
    for (const b of boxes) {
      const vertical = b.h >= b.w * 1.5 && b.h > 2 * REC_HEIGHT * 0.5;
      const crop = cropResize(img, b, vertical);
      const { text, conf } = await this.recognizeCrop(crop);
      const t = text.trim();
      if (!t) continue;
      lines.push({
        text: t,
        confidence: conf,
        box: { x: b.x / img.width, y: b.y / img.height, width: b.w / img.width, height: b.h / img.height },
        vertical,
      });
    }
    return lines;
  }

  /**
   * 指定した領域（正規化座標）を、余白を広げて読み直す（氏名・会社名の照合用）。
   * 検出をやり直さず、切り出し方だけを変えて同じ文字列になるかを確かめる。
   */
  async reread(img: RGBAImage, box: { x: number; y: number; width: number; height: number }, pad = 0.25): Promise<string> {
    const h = box.height * img.height;
    const b: Box = {
      x: box.x * img.width - h * pad, y: box.y * img.height - h * pad,
      w: box.width * img.width + 2 * h * pad, h: h * (1 + 2 * pad), score: 1,
    };
    const { text } = await this.recognizeCrop(cropResize(img, clampBox(b, img.width, img.height), false));
    return text.trim();
  }

  // ---- 検出 ----

  async detect(img: RGBAImage): Promise<Box[]> {
    const { width: W, height: H } = img;
    const scale = Math.min(1, this.opts.detLimitSide / Math.max(W, H));
    const rw = Math.max(32, Math.round((W * scale) / 32) * 32);
    const rh = Math.max(32, Math.round((H * scale) / 32) * 32);
    const resized = resizeRGBA(img, rw, rh);
    // BGR 順、ImageNet 平均・分散で正規化（PaddleOCR の det 前処理）
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    const input = new Float32Array(3 * rw * rh);
    const plane = rw * rh;
    for (let i = 0; i < plane; i++) {
      const r = resized.data[i * 4] / 255, g = resized.data[i * 4 + 1] / 255, b = resized.data[i * 4 + 2] / 255;
      input[i] = (b - mean[0]) / std[0];
      input[plane + i] = (g - mean[1]) / std[1];
      input[2 * plane + i] = (r - mean[2]) / std[2];
    }
    const out = await this.det.run({ [this.det.inputNames[0]]: new this.ort.Tensor('float32', input, [1, 3, rh, rw]) });
    const prob = out[this.det.outputNames[0]].data as Float32Array;
    const boxes = boxesFromProbMap(prob, rw, rh, this.opts.detThresh, this.opts.boxThresh, this.opts.unclipRatio);
    const sx = W / rw, sy = H / rh;
    return boxes
      .map((b) => clampBox({ x: b.x * sx, y: b.y * sy, w: b.w * sx, h: b.h * sy, score: b.score }, W, H))
      .filter((b) => b.w >= 4 && b.h >= 4)
      .sort((a, b) => (Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < Math.min(a.h, b.h) * 0.5 ? a.x - b.x : a.y - b.y));
  }

  // ---- 認識 ----

  async recognizeCrop(crop: { data: Float32Array; width: number }): Promise<{ text: string; conf: number }> {
    const out = await this.rec.run({
      [this.rec.inputNames[0]]: new this.ort.Tensor('float32', crop.data, [1, 3, REC_HEIGHT, crop.width]),
    });
    const t = out[this.rec.outputNames[0]];
    const [, steps, classes] = t.dims as number[];
    const data = t.data as Float32Array;
    let text = '';
    let last = -1;
    let confSum = 0, confN = 0;
    for (let s = 0; s < steps; s++) {
      let best = 0, bestP = -Infinity;
      const off = s * classes;
      for (let c = 0; c < classes; c++) {
        const p = data[off + c];
        if (p > bestP) { bestP = p; best = c; }
      }
      if (best !== 0 && best !== last) {
        text += this.keys[best] ?? '';
        confSum += bestP; confN++;
      }
      last = best;
    }
    return { text, conf: confN ? confSum / confN : 0 };
  }
}

export interface Box { x: number; y: number; w: number; h: number; score: number }

function clampBox(b: Box, W: number, H: number): Box {
  const x = Math.max(0, Math.min(W - 1, b.x)), y = Math.max(0, Math.min(H - 1, b.y));
  return { x, y, w: Math.min(W - x, b.w), h: Math.min(H - y, b.h), score: b.score };
}

/**
 * 確率マップから文字領域を取り出す（連結成分 → 外接矩形 → 拡張）。
 * 名刺は事前に台形補正するため、軸に平行な矩形で十分とする。
 */
export function boxesFromProbMap(prob: Float32Array, w: number, h: number, thresh: number, boxThresh: number, unclip: number): Box[] {
  const labels = new Int32Array(w * h).fill(-1);
  const boxes: Box[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (labels[start] !== -1 || prob[start] <= thresh) continue;
    let minX = w, minY = h, maxX = 0, maxY = 0, sum = 0, n = 0;
    stack.push(start);
    labels[start] = boxes.length;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p - x) / w;
      sum += prob[p]; n++;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      // 4 近傍
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (y > 0) visit(p - w);
      if (y < h - 1) visit(p + w);
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const score = sum / n;
    if (Math.min(bw, bh) < 3 || score < boxThresh) { boxes.push({ x: 0, y: 0, w: 0, h: 0, score: -1 }); continue; }
    // 外周を unclip（PaddleOCR と同じく 面積×率/周長 だけ広げる）
    const d = (bw * bh * unclip) / (2 * (bw + bh));
    boxes.push({ x: minX - d, y: minY - d, w: bw + 2 * d, h: bh + 2 * d, score });
  }
  return boxes.filter((b) => b.score >= 0);

  function visit(q: number) {
    if (labels[q] === -1 && prob[q] > thresh) {
      labels[q] = boxes.length;
      stack.push(q);
    }
  }
}

/** 双線形補間による RGBA リサイズ */
export function resizeRGBA(img: RGBAImage, nw: number, nh: number): RGBAImage {
  const out = new Uint8ClampedArray(nw * nh * 4);
  const sx = img.width / nw, sy = img.height / nh;
  for (let y = 0; y < nh; y++) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5);
    const y0 = Math.min(img.height - 1, Math.floor(fy)), y1 = Math.min(img.height - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < nw; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5);
      const x0 = Math.min(img.width - 1, Math.floor(fx)), x1 = Math.min(img.width - 1, x0 + 1), wx = fx - x0;
      for (let c = 0; c < 4; c++) {
        const a = img.data[(y0 * img.width + x0) * 4 + c], b = img.data[(y0 * img.width + x1) * 4 + c];
        const cc = img.data[(y1 * img.width + x0) * 4 + c], d = img.data[(y1 * img.width + x1) * 4 + c];
        out[(y * nw + x) * 4 + c] = (a * (1 - wx) + b * wx) * (1 - wy) + (cc * (1 - wx) + d * wx) * wy;
      }
    }
  }
  return { data: out, width: nw, height: nh };
}

/**
 * 行を切り出し、高さ 48px に合わせて認識モデルの入力（BGR, -1〜1）にする。縦書きは 90° 回転。
 * 縮小時は画素を間引かず、範囲内の平均（面積平均）を取る。間引くと「ャ」「ジ」の濁点など細い線が消えるため。
 */
function cropResize(img: RGBAImage, b: Box, vertical: boolean): { data: Float32Array; width: number } {
  const bw = Math.max(1, b.w), bh = Math.max(1, b.h);
  const srcW = vertical ? bh : bw, srcH = vertical ? bw : bh; // 回転後の大きさ
  const outW = Math.max(16, Math.min(3200, Math.ceil((REC_HEIGHT * srcW) / srcH)));
  const data = new Float32Array(3 * REC_HEIGHT * outW);
  const plane = REC_HEIGHT * outW;
  const scale = srcH / REC_HEIGHT; // 出力 1 画素あたりの元画素数
  const taps = Math.max(1, Math.min(4, Math.ceil(scale)));
  const W = img.width, H = img.height, d = img.data;
  const sample = (px: number, py: number, c: number) => {
    // 双線形補間
    const x = Math.min(W - 1, Math.max(0, px - 0.5)), y = Math.min(H - 1, Math.max(0, py - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
    const fx = x - x0, fy = y - y0;
    return (d[(y0 * W + x0) * 4 + c] * (1 - fx) + d[(y0 * W + x1) * 4 + c] * fx) * (1 - fy)
      + (d[(y1 * W + x0) * 4 + c] * (1 - fx) + d[(y1 * W + x1) * 4 + c] * fx) * fy;
  };
  for (let y = 0; y < REC_HEIGHT; y++) {
    for (let x = 0; x < outW; x++) {
      let r = 0, g = 0, bl = 0;
      for (let ty = 0; ty < taps; ty++) for (let tx = 0; tx < taps; tx++) {
        // 回転後座標 (u, v) → 元画像座標
        const u = ((x + (tx + 0.5) / taps) / outW) * srcW, v = ((y + (ty + 0.5) / taps) / REC_HEIGHT) * srcH;
        // 縦書きは反時計回り 90°（上→下 を 左→右 に）
        const px = vertical ? b.x + (bw - v) : b.x + u;
        const py = vertical ? b.y + u : b.y + v;
        r += sample(px, py, 0); g += sample(px, py, 1); bl += sample(px, py, 2);
      }
      const n = taps * taps, i = y * outW + x;
      data[i] = bl / n / 127.5 - 1;
      data[plane + i] = g / n / 127.5 - 1;
      data[2 * plane + i] = r / n / 127.5 - 1;
    }
  }
  return { data, width: outW };
}
