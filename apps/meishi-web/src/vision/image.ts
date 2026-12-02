// 画像処理（ブラウザ・Node 共通の純粋関数）
// - 名刺の四隅検出（二値化 → 連結成分 → 凸包 → 4 点に近似）
// - 台形補正（射影変換）
// - 明るさ・コントラスト補正、回転
// - フレームの明るさ・鮮鋭度・知覚ハッシュ

import type { Quad, Point } from '../core/autocapture';

export interface RGBA { data: Uint8ClampedArray; width: number; height: number }
export interface Gray { data: Uint8Array; width: number; height: number }

export function toGray(img: RGBA): Gray {
  const n = img.width * img.height;
  const g = new Uint8Array(n);
  const d = img.data;
  for (let i = 0; i < n; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
  return { data: g, width: img.width, height: img.height };
}

/** 面積平均による縮小（グレースケール） */
export function downscaleGray(g: Gray, maxSide: number): Gray {
  const s = Math.min(1, maxSide / Math.max(g.width, g.height));
  if (s === 1) return g;
  const w = Math.max(1, Math.round(g.width * s)), h = Math.max(1, Math.round(g.height * s));
  const out = new Uint8Array(w * h);
  const fx = g.width / w, fy = g.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      let sum = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { sum += g.data[yy * g.width + xx]; n++; }
      out[y * w + x] = sum / n;
    }
  }
  return { data: out, width: w, height: h };
}

function boxBlur(g: Gray, r: number): Gray {
  const { width: w, height: h } = g;
  const tmp = new Float32Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += g.data[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += g.data[y * w + Math.min(w - 1, x + r + 1)] - g.data[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return { data: out, width: w, height: h };
}

export function otsu(g: Gray): number {
  const hist = new Array(256).fill(0);
  for (const v of g.data) hist[v]++;
  const total = g.data.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

function convexHull(pts: Point[]): Point[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  const upper: Point[] = [];
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function polygonArea(p: Point[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length; s += p[i].x * p[j].y - p[j].x * p[i].y; }
  return Math.abs(s) / 2;
}

/** 凸包を面積最大の四角形で近似する（各頂点を順に入れ替えて局所最適化） */
function bestQuadOnHull(hull: Point[]): Point[] | null {
  const n = hull.length;
  if (n < 4) return null;
  let idx = [0, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4)];
  const area = (ix: number[]) => polygonArea(ix.map((i) => hull[i]));
  let best = area(idx);
  for (let iter = 0; iter < 20; iter++) {
    let improved = false;
    for (let k = 0; k < 4; k++) {
      const lo = idx[(k + 3) % 4], hi = idx[(k + 1) % 4];
      for (let c = (lo + 1) % n; c !== hi; c = (c + 1) % n) {
        const t = [...idx]; t[k] = c;
        const a = area(t);
        if (a > best + 1e-9) { best = a; idx = t; improved = true; }
      }
    }
    if (!improved) break;
  }
  return idx.map((i) => hull[i]);
}

/** 四隅を「左上・右上・右下・左下」の順に並べる */
export function orderQuad(p: Point[]): Quad {
  const c = { x: p.reduce((s, q) => s + q.x, 0) / 4, y: p.reduce((s, q) => s + q.y, 0) / 4 };
  const sorted = [...p].sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
  // atan2 順（-π〜π）で左上が先頭になるよう回転：x+y が最小の点から
  let start = 0;
  sorted.forEach((q, i) => { if (q.x + q.y < sorted[start].x + sorted[start].y) start = i; });
  const r = [...sorted.slice(start), ...sorted.slice(0, start)];
  return [r[0], r[1], r[2], r[3]];
}

export interface DetectOptions { maxSide?: number; minAreaRatio?: number }

/**
 * 名刺の四隅を検出する。返り値は正規化座標。見つからなければ null。
 * 背景より明るい名刺・暗い名刺の両方を試し、名刺らしさ（面積・縦横比・四角形への当てはまり）が最も高いものを選ぶ。
 */
export function detectCard(img: RGBA | Gray, opts: DetectOptions = {}): Quad | null {
  const gray = 'data' in img && img.data.length === img.width * img.height ? (img as Gray) : toGray(img as RGBA);
  const g = boxBlur(downscaleGray(gray, opts.maxSide ?? 320), 1);
  const { width: w, height: h } = g;
  const thr = otsu(g);
  let best: { quad: Point[]; score: number } | null = null;
  for (const bright of [true, false]) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) mask[i] = (bright ? g.data[i] > thr : g.data[i] < thr) ? 1 : 0;
    const labels = new Int32Array(w * h).fill(-1);
    const stack: number[] = [];
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || labels[s] !== -1) continue;
      const pts: Point[] = [];
      let touches = 0;
      stack.push(s); labels[s] = s;
      while (stack.length) {
        const p = stack.pop()!;
        const x = p % w, y = (p - x) / w;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches++;
        // 境界画素だけ保持（凸包計算の高速化）
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[p - 1] || !mask[p + 1] || !mask[p - w] || !mask[p + w]) pts.push({ x, y });
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
          if (q >= 0 && mask[q] && labels[q] === -1) { labels[q] = s; stack.push(q); }
        }
      }
      if (pts.length < 20) continue;
      const hull = convexHull(pts);
      const hullArea = polygonArea(hull);
      if (hullArea < w * h * (opts.minAreaRatio ?? 0.08) || hullArea > w * h * 0.97) continue;
      const quad = bestQuadOnHull(hull);
      if (!quad) continue;
      const qa = polygonArea(quad);
      const fit = qa / hullArea; // 1 に近いほど四角形
      const o = orderQuad(quad);
      const wTop = Math.hypot(o[1].x - o[0].x, o[1].y - o[0].y), wBot = Math.hypot(o[2].x - o[3].x, o[2].y - o[3].y);
      const hL = Math.hypot(o[3].x - o[0].x, o[3].y - o[0].y), hR = Math.hypot(o[2].x - o[1].x, o[2].y - o[1].y);
      const aspect = Math.min(wTop + wBot, hL + hR) / Math.max(wTop + wBot, hL + hR);
      if (fit < 0.88 || aspect < 0.4 || aspect > 0.9) continue;
      // 画面の端に大きく接するもの（背景）は除外
      if (touches > (w + h) * 0.3) continue;
      const score = qa / (w * h) + fit - Math.abs(aspect - 0.6);
      if (!best || score > best.score) best = { quad, score };
    }
  }
  if (!best) return null;
  return orderQuad(best.quad.map((p) => ({ x: (p.x + 0.5) / w, y: (p.y + 0.5) / h })));
}

// ---- 射影変換 ----

/** 4 点対応から射影変換行列（dst → src）を求める */
export function homography(src: Point[], dst: Point[]): number[] {
  // dst の点を src に写す行列 H（8 未知数）を解く
  const A: number[][] = [], b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x: X, y: Y } = dst[i], { x, y } = src[i];
    A.push([X, Y, 1, 0, 0, 0, -x * X, -x * Y]); b.push(x);
    A.push([0, 0, 0, X, Y, 1, -y * X, -y * Y]); b.push(y);
  }
  // ガウスの消去法
  for (let c = 0; c < 8; c++) {
    let piv = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return [...b.map((v, i) => v / A[i][i]), 1];
}

/** 四隅（正規化座標）で囲まれた領域を長方形に引き伸ばす（台形補正・傾き補正） */
export function warpQuad(img: RGBA, quad: Quad, maxLongSide = 2400): RGBA {
  const P = quad.map((p) => ({ x: p.x * img.width, y: p.y * img.height }));
  const wTop = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y), wBot = Math.hypot(P[2].x - P[3].x, P[2].y - P[3].y);
  const hL = Math.hypot(P[3].x - P[0].x, P[3].y - P[0].y), hR = Math.hypot(P[2].x - P[1].x, P[2].y - P[1].y);
  let ow = (wTop + wBot) / 2, oh = (hL + hR) / 2;
  const s = Math.min(1, maxLongSide / Math.max(ow, oh));
  ow = Math.max(8, Math.round(ow * s)); oh = Math.max(8, Math.round(oh * s));
  const H = homography(P, [{ x: 0, y: 0 }, { x: ow, y: 0 }, { x: ow, y: oh }, { x: 0, y: oh }]);
  const out = new Uint8ClampedArray(ow * oh * 4);
  const W = img.width, Hh = img.height, d = img.data;
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const z = H[6] * X + H[7] * Y + 1;
      const sx = (H[0] * X + H[1] * Y + H[2]) / z - 0.5, sy = (H[3] * X + H[4] * Y + H[5]) / z - 0.5;
      const x0 = Math.max(0, Math.min(W - 1, Math.floor(sx))), y0 = Math.max(0, Math.min(Hh - 1, Math.floor(sy)));
      const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(Hh - 1, y0 + 1);
      const fx = Math.min(1, Math.max(0, sx - x0)), fy = Math.min(1, Math.max(0, sy - y0));
      const o = (y * ow + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = d[(y0 * W + x0) * 4 + c], b = d[(y0 * W + x1) * 4 + c], cc = d[(y1 * W + x0) * 4 + c], dd = d[(y1 * W + x1) * 4 + c];
        out[o + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (cc * (1 - fx) + dd * fx) * fy;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, width: ow, height: oh };
}

// ---- 補正 ----

/** 長辺を指定範囲に収める（双線形） */
export function fitSize(img: RGBA, minLong: number, maxLong: number): RGBA {
  const long = Math.max(img.width, img.height);
  const s = long < minLong ? minLong / long : long > maxLong ? maxLong / long : 1;
  if (Math.abs(s - 1) < 0.02) return img;
  const nw = Math.round(img.width * s), nh = Math.round(img.height * s);
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(img.height - 1, Math.max(0, (y + 0.5) / s - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(img.height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(img.width - 1, Math.max(0, (x + 0.5) / s - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(img.width - 1, x0 + 1), fx = sx - x0;
      for (let c = 0; c < 4; c++) {
        const a = img.data[(y0 * img.width + x0) * 4 + c], b = img.data[(y0 * img.width + x1) * 4 + c];
        const cc = img.data[(y1 * img.width + x0) * 4 + c], d = img.data[(y1 * img.width + x1) * 4 + c];
        out[(y * nw + x) * 4 + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (cc * (1 - fx) + d * fx) * fy;
      }
    }
  }
  return { data: out, width: nw, height: nh };
}

/** 明るさ・コントラストの自動補正（輝度の 1%〜99% を引き伸ばす） */
export function autoLevels(img: RGBA, low = 0.01, high = 0.99, grayscale = false, gamma = 1): RGBA {
  const g = toGray(img);
  const hist = new Array(256).fill(0);
  for (const v of g.data) hist[v]++;
  const n = g.data.length;
  let acc = 0, lo = 0, hi = 255;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * low) { lo = i; break; } }
  acc = 0;
  for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= n * (1 - high)) { hi = i; break; } }
  if (hi - lo < 10) { lo = 0; hi = 255; }
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = 255 * Math.pow(Math.min(1, Math.max(0, (i - lo) / (hi - lo))), gamma);
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < n; i++) {
    if (grayscale) { const v = lut[g.data[i]]; out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v; }
    else for (let c = 0; c < 3; c++) out[i * 4 + c] = lut[img.data[i * 4 + c]];
    out[i * 4 + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

/** 90° 単位の回転（時計回り） */
export function rotate(img: RGBA, deg: 90 | 180 | 270): RGBA {
  const { width: w, height: h } = img;
  const nw = deg === 180 ? w : h, nh = deg === 180 ? h : w;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let nx: number, ny: number;
    if (deg === 90) { nx = h - 1 - y; ny = x; } else if (deg === 180) { nx = w - 1 - x; ny = h - 1 - y; } else { nx = y; ny = w - 1 - x; }
    const s = (y * w + x) * 4, d = (ny * nw + nx) * 4;
    out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2]; out[d + 3] = 255;
  }
  return { data: out, width: nw, height: nh };
}

// ---- フレーム解析 ----

export interface FrameStats { brightness: number; sharpness: number; signature: number[] | null }

/**
 * 名刺の「文字の配置」の特徴量（同じ名刺かどうかの判定用）。
 * 名刺領域を 128×80 に台形補正し、輝度勾配（文字のある場所で大きい）を 64×40 にまとめたもの。
 * 白い名刺どうしでも、文字の位置が違えば異なる値になる。
 */
export function cardSignature(g: Gray, quad: Quad): number[] {
  const P = quad.map((p) => ({ x: p.x * g.width, y: p.y * g.height }));
  const wide = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y) >= Math.hypot(P[3].x - P[0].x, P[3].y - P[0].y);
  const W = wide ? 128 : 80, H = wide ? 80 : 128;
  const Hm = homography(P, [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }]);
  const px = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = x + 0.5, Y = y + 0.5, z = Hm[6] * X + Hm[7] * Y + 1;
    const sx = Math.round((Hm[0] * X + Hm[1] * Y + Hm[2]) / z), sy = Math.round((Hm[3] * X + Hm[4] * Y + Hm[5]) / z);
    px[y * W + x] = g.data[Math.min(g.height - 1, Math.max(0, sy)) * g.width + Math.min(g.width - 1, Math.max(0, sx))];
  }
  const out: number[] = [];
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    let e = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const xx = Math.min(W - 2, x + dx), yy = Math.min(H - 2, y + dy);
      const c = px[yy * W + xx];
      e += Math.abs(px[yy * W + xx + 1] - c) + Math.abs(px[(yy + 1) * W + xx] - c);
    }
    out.push(e);
  }
  return out;
}

/** 名刺領域（無ければ中央）の明るさ・鮮鋭度・特徴量 */
export function frameStats(g: Gray, quad: Quad | null): FrameStats {
  const { width: w, height: h } = g;
  let minX = w * 0.2, maxX = w * 0.8, minY = h * 0.3, maxY = h * 0.7;
  if (quad) {
    minX = Math.min(...quad.map((p) => p.x)) * w; maxX = Math.max(...quad.map((p) => p.x)) * w;
    minY = Math.min(...quad.map((p) => p.y)) * h; maxY = Math.max(...quad.map((p) => p.y)) * h;
  }
  minX = Math.max(1, Math.floor(minX)); minY = Math.max(1, Math.floor(minY));
  maxX = Math.min(w - 2, Math.ceil(maxX)); maxY = Math.min(h - 2, Math.ceil(maxY));
  if (maxX - minX < 16 || maxY - minY < 16) return { brightness: 0.5, sharpness: 0, signature: null };
  const px = (x: number, y: number) => g.data[y * w + x];
  let sum = 0, n = 0, ls = 0, lq = 0;
  const step = Math.max(1, Math.floor((maxX - minX) / 160));
  for (let y = minY; y < maxY; y += step) for (let x = minX; x < maxX; x += step) {
    const c = px(x, y);
    sum += c; n++;
    const lap = 4 * c - px(x - 1, y) - px(x + 1, y) - px(x, y - 1) - px(x, y + 1);
    ls += lap; lq += lap * lap;
  }
  const mean = ls / n;
  const variance = lq / n - mean * mean;
  return { brightness: sum / n / 255, sharpness: Math.min(1, variance / 300), signature: quad ? cardSignature(g, quad) : null };
}
