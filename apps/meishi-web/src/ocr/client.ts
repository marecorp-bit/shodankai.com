// 画面側から Web Worker を呼び出すための窓口。

import type { QualityPolicy } from '../core/quality';
import type { Quad } from '../core/autocapture';
import type { OCRAttempt } from '../core/evaluation';

export interface ProcessResponse {
  quad: Quad | null;
  processedBlob: Blob;
  chosen: OCRAttempt;
  attempts: { variant: string; verdict: string; score: number }[];
  ms: number;
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../workers/ocr.worker.ts', import.meta.url), { type: 'module' });
    worker.postMessage({ type: 'init', base: new URL('./', document.baseURI).href });
    worker.onmessage = (e) => {
      const { id, result, error } = e.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (error) p.reject(new Error(error)); else p.resolve(result);
    };
  }
  return worker;
}

function call<T>(msg: Record<string, unknown>): Promise<T> {
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    getWorker().postMessage({ ...msg, id });
  });
}

export const warmupOCR = () => call<void>({ type: 'warmup' });

export const processInWorker = (blob: Blob, policy: QualityPolicy, retry: boolean, hintQuad: Quad | null) =>
  call<ProcessResponse>({ type: 'process', blob, policy, retry, hintQuad });

const readingCache = new Map<string, Promise<string>>();
/** 漢字の氏名の読みを端末内辞書で推定する（未確定の参考値） */
export function estimateReading(text: string): Promise<string> {
  if (typeof Worker === 'undefined' || typeof document === 'undefined') return Promise.resolve('');
  // 読み推定は補助機能。辞書の読み込みに失敗・遅延しても登録処理を止めないよう、5 秒で打ち切る
  if (!readingCache.has(text)) {
    const timeout = new Promise<string>((res) => setTimeout(() => res(''), 5000));
    readingCache.set(text, Promise.race([call<string>({ type: 'reading', text }).catch(() => ''), timeout]));
  }
  return readingCache.get(text)!;
}

// ---- フレーム解析 ----
let frameWorker: Worker | null = null;
let frameSeq = 0;
const framePending = new Map<number, (r: FrameResult) => void>();

export interface FrameResult { quad: Quad | null; brightness: number; sharpness: number; signature: number[] | null }

export function analyzeFrame(img: ImageData): Promise<FrameResult> {
  if (!frameWorker) {
    frameWorker = new Worker(new URL('../workers/frame.worker.ts', import.meta.url), { type: 'module' });
    frameWorker.onmessage = (e) => { const cb = framePending.get(e.data.id); framePending.delete(e.data.id); cb?.(e.data); };
  }
  const id = ++frameSeq;
  return new Promise((resolve) => {
    framePending.set(id, resolve);
    frameWorker!.postMessage({ id, buffer: img.data.buffer, width: img.width, height: img.height }, [img.data.buffer]);
  });
}
