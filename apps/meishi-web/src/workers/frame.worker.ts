// カメラ映像のフレーム解析（四隅検出・明るさ・鮮鋭度・知覚ハッシュ）を行う Web Worker。
import { detectCard, frameStats, toGray } from '../vision/image';

self.onmessage = (e: MessageEvent) => {
  const { id, buffer, width, height } = e.data as { id: number; buffer: ArrayBuffer; width: number; height: number };
  const rgba = { data: new Uint8ClampedArray(buffer), width, height };
  const gray = toGray(rgba);
  const quad = detectCard(gray, { maxSide: 320, minAreaRatio: 0.06 });
  const stats = frameStats(gray, quad);
  (self as unknown as Worker).postMessage({ id, quad, ...stats });
};
