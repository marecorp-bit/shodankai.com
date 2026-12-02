// 名刺画像の処理（補正・OCR・抽出）と、氏名の読み推定を行う Web Worker。
// 画面の操作を止めないよう、重い処理はすべてここで行う。通信は自分のサイトのファイル取得のみ。

import * as ort from 'onnxruntime-web/wasm';
import { PaddleOCR } from '../ocr/paddle';
import { processCardImage } from '../scan/processCard';
import type { QualityPolicy } from '../core/quality';
import type { Quad } from '../core/autocapture';
import type { RGBA } from '../vision/image';

let base = '';
let ocrPromise: Promise<PaddleOCR> | null = null;

function getOCR(): Promise<PaddleOCR> {
  if (!ocrPromise) {
    ocrPromise = (async () => {
      ort.env.wasm.numThreads = 1; // SharedArrayBuffer 不要の単一スレッド
      ort.env.wasm.wasmPaths = base + 'ort/';
      const [det, rec, keys] = await Promise.all([
        ort.InferenceSession.create(base + 'models/det.onnx', { executionProviders: ['wasm'] }),
        ort.InferenceSession.create(base + 'models/rec.onnx', { executionProviders: ['wasm'] }),
        fetch(base + 'models/keys.txt').then((r) => { if (!r.ok) throw new Error(`keys.txt: HTTP ${r.status}`); return r.text(); }),
      ]);
      return new PaddleOCR(ort as never, det as never, rec as never, PaddleOCR.parseKeys(keys));
    })();
    ocrPromise.catch(() => { ocrPromise = null; });
  }
  return ocrPromise;
}

async function decode(blob: Blob, maxSide = 3200): Promise<RGBA> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const d = ctx.getImageData(0, 0, w, h);
  return { data: d.data, width: w, height: h };
}

async function encode(img: RGBA): Promise<Blob> {
  const canvas = new OffscreenCanvas(img.width, img.height);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
}

// ---- 読み推定（kuromoji / IPA 辞書）----
type Tokenizer = { tokenize(s: string): { surface_form: string; reading?: string }[] };
let tokenizerPromise: Promise<Tokenizer> | null = null;

/** kuromoji が読む辞書 URL（*.dat.gz）を、実際に置いてある *.dat.gz.bin に読み替える */
function patchDictionaryRequests() {
  const proto = XMLHttpRequest.prototype as XMLHttpRequest & { __meishiPatched?: boolean };
  if (proto.__meishiPatched) return;
  const open = proto.open;
  proto.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    const u = String(url);
    return (open as (...a: unknown[]) => void).call(this, method, /\/dict\/[^/]+\.dat\.gz$/.test(u) ? u + '.bin' : u, ...(rest.length ? rest : [true]));
  } as typeof proto.open;
  proto.__meishiPatched = true;
}

async function getTokenizer(): Promise<Tokenizer> {
  if (!tokenizerPromise) {
    patchDictionaryRequests();
    tokenizerPromise = import('kuromoji').then((m) => new Promise<Tokenizer>((resolve, reject) => {
      const k = (m as unknown as { default?: unknown }).default ?? m;
      (k as { builder(o: { dicPath: string }): { build(cb: (e: unknown, t: Tokenizer) => void): void } })
        // kuromoji は path.join でパスを結合するため「https://」を壊さないよう、オリジンからの絶対パスで渡す
        .builder({ dicPath: new URL('dict/', base).pathname })
        .build((err, t) => (err ? reject(err) : resolve(t)));
    }));
    tokenizerPromise.catch(() => { tokenizerPromise = null; });
  }
  return tokenizerPromise;
}

const kataToHira = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

async function reading(text: string): Promise<string> {
  const t = await getTokenizer();
  const parts = text.split(/[ 　]+/).filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    let r = '';
    for (const tok of t.tokenize(part)) {
      if (tok.reading && tok.reading !== '*') r += kataToHira(tok.reading);
      else if (/^[぀-ヿ]+$/.test(tok.surface_form)) r += kataToHira(tok.surface_form);
      else return '';
    }
    out.push(r);
  }
  return out.join(' ');
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  try {
    if (msg.type === 'init') { base = msg.base; return; }
    if (msg.type === 'warmup') { await getOCR(); (self as unknown as Worker).postMessage({ type: 'done', id: msg.id }); return; }
    if (msg.type === 'reading') {
      (self as unknown as Worker).postMessage({ type: 'done', id: msg.id, result: await reading(msg.text) });
      return;
    }
    if (msg.type === 'process') {
      const ocr = await getOCR();
      const img = await decode(msg.blob as Blob);
      const t0 = performance.now();
      const r = await processCardImage(img, (i) => ocr.recognize(i), msg.policy as QualityPolicy, msg.retry as boolean, msg.hintQuad as Quad | null,
        (i, box) => ocr.reread(i, box));
      const processedBlob = await encode(r.processed);
      (self as unknown as Worker).postMessage({
        type: 'done', id: msg.id,
        result: {
          quad: r.quad,
          processedBlob,
          chosen: r.chosen,
          attempts: r.attempts.map((a) => ({ variant: a.variant, verdict: a.report.verdict, score: a.report.score })),
          ms: Math.round(performance.now() - t0),
        },
      });
    }
  } catch (err) {
    (self as unknown as Worker).postMessage({ type: 'done', id: msg.id, error: String((err as Error)?.message ?? err) });
  }
};
