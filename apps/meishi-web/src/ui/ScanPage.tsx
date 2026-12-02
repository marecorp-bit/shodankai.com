import { useEffect, useRef, useState } from 'react';
import { AutoCaptureEngine, GUIDANCE_TEXT, type Guidance, type Quad } from '../core/autocapture';
import { analyzeFrame, warmupOCR } from '../ocr/client';
import { pipeline, usePipeline } from '../scan/pipeline';
import { setSettings, useSettings } from '../settings';
import { navigate, useQueryParam } from './router';
import { Icon } from './components';

const ANALYZE_LONG_SIDE = 480;

/** 写真から取り込む画像も長辺 2400px の JPEG にそろえる（読めない形式ならそのまま） */
async function shrinkImage(file: Blob): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.9))) ?? file;
  } catch {
    return file;
  }
}

/** スキャン画面：名刺をかざすだけで撮影・OCR・登録が連続で進む */
export default function ScanPage() {
  const attachTo = useQueryParam('attach'); // 裏面を 1 枚だけ撮るモード
  const settings = useSettings();
  const state = usePipeline();
  const videoRef = useRef<HTMLVideoElement>(null);
  const engineRef = useRef(new AutoCaptureEngine());
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  const capturingRef = useRef(false);
  const lastSigRef = useRef<number[] | null>(null);
  const lastQuadRef = useRef<Quad | null>(null);
  const lastFrontRef = useRef<string | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [status, setStatus] = useState<'starting' | 'ready' | 'error'>('starting');
  const [error, setError] = useState('');
  const [guidance, setGuidance] = useState<Guidance>('searching');
  const [quad, setQuad] = useState<Quad | null>(null);
  const [paused, setPaused] = useState(false);
  const [flash, setFlash] = useState(false);
  const [expectBack, setExpectBack] = useState(false);
  const [videoSize, setVideoSize] = useState({ w: 1080, h: 1920 });
  const [torch, setTorch] = useState<boolean | null>(null);
  const expectBackRef = useRef(false);
  expectBackRef.current = expectBack;

  useEffect(() => {
    let alive = true;
    void warmupOCR().catch(() => { /* 初回の処理時に再試行される */ });
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('このブラウザではカメラを使えません。iPhone の Safari で開いてください。');
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
        });
        if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play();
        setVideoSize({ w: v.videoWidth, h: v.videoHeight });
        const track = stream.getVideoTracks()[0];
        const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };
        if (caps.torch) setTorch(false);
        if (caps.focusMode?.includes('continuous')) void track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
        setStatus('ready');
      } catch (e) {
        const err = e as Error;
        setError(err.name === 'NotAllowedError'
          ? 'カメラの使用が許可されていません。iPhone の「設定」→「Safari」→「カメラ」で許可してから、もう一度開いてください。'
          : err.message || 'カメラを起動できませんでした。');
        setStatus('error');
      }
    })();
    return () => {
      alive = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  // フレーム解析ループ（約 8 回/秒）
  useEffect(() => {
    if (status !== 'ready') return;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const timer = window.setInterval(async () => {
      const v = videoRef.current;
      if (busyRef.current || !v || v.readyState < 2 || document.hidden) return;
      busyRef.current = true;
      try {
        const s = ANALYZE_LONG_SIDE / Math.max(v.videoWidth, v.videoHeight);
        canvas.width = Math.round(v.videoWidth * s); canvas.height = Math.round(v.videoHeight * s);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const r = await analyzeFrame(ctx.getImageData(0, 0, canvas.width, canvas.height));
        lastSigRef.current = r.signature;
        lastQuadRef.current = r.quad;
        const d = engineRef.current.process({ ...r, t: performance.now() / 1000 });
        setQuad(r.quad);
        if (d.kind === 'capture') {
          if (settingsRef.current.autoCapture) { setGuidance('capturing'); void capture(); }
          else setGuidance('holdStill');
        } else setGuidance(d.guidance);
      } finally {
        busyRef.current = false;
      }
    }, 120);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  function feedback() {
    setFlash(true);
    setTimeout(() => setFlash(false), 90);
    navigator.vibrate?.(40);
    if (settingsRef.current.captureSound) {
      try {
        const ac = audioRef.current ?? (audioRef.current = new AudioContext());
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = 1400; g.gain.setValueAtTime(0.15, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.08);
        o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.09);
      } catch { /* 音が出せなくても続ける */ }
    }
  }

  async function capture() {
    const v = videoRef.current;
    if (!v || capturingRef.current) return;
    capturingRef.current = true;
    try {
      // 元画像は長辺 2400px に抑えて保存（文字は十分読め、数千枚でも容量を圧迫しない）
      const s = Math.min(1, 2400 / Math.max(v.videoWidth, v.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(v.videoWidth * s); canvas.height = Math.round(v.videoHeight * s);
      canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
      engineRef.current.didCapture(performance.now() / 1000, lastSigRef.current);
      if (!blob) throw new Error('撮影に失敗しました');
      feedback();
      const hint = lastQuadRef.current;
      if (attachTo) {
        await pipeline.enqueue(blob, 'back', attachTo, hint);
        navigate(`/person/${attachTo}`);
        return;
      }
      if (settingsRef.current.pairMode && expectBackRef.current && lastFrontRef.current) {
        await pipeline.enqueue(blob, 'back', lastFrontRef.current, hint);
        setExpectBack(false);
      } else {
        lastFrontRef.current = await pipeline.enqueue(blob, 'front', undefined, hint);
        setExpectBack(settingsRef.current.pairMode);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      capturingRef.current = false;
    }
  }

  function togglePause() {
    engineRef.current.paused = !paused;
    setPaused(!paused);
    setGuidance(!paused ? 'paused' : 'searching');
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try { await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch); } catch { setTorch(null); }
  }

  async function importFiles(files: FileList | null) {
    if (!files) return;
    for (const f of Array.from(files)) await pipeline.enqueue(await shrinkImage(f), attachTo ? 'back' : 'front', attachTo ?? undefined);
    if (attachTo) navigate(`/person/${attachTo}`);
  }

  const { w, h } = videoSize;
  const guideW = Math.min(w, h) * 0.86, guideH = (guideW * 55) / 91;
  const active = guidance === 'capturing' || guidance === 'holdStill';

  return (
    <div className="scan">
      <video ref={videoRef} playsInline muted autoPlay />
      <svg className="overlay" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice">
        {quad ? (
          <polygon points={quad.map((p) => `${p.x * w},${p.y * h}`).join(' ')}
            fill={active ? 'rgba(34,197,94,0.18)' : 'rgba(255,255,255,0.12)'} stroke={active ? '#22c55e' : '#fff'} strokeWidth={Math.max(w, h) / 200} strokeLinejoin="round" />
        ) : (
          <rect x={(w - guideW) / 2} y={(h - guideH) / 2} width={guideW} height={guideH} rx={guideW / 30}
            fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth={Math.max(w, h) / 300} strokeDasharray={`${guideW / 25} ${guideW / 35}`} />
        )}
      </svg>
      <div className={`flash ${flash ? 'on' : ''}`} />

      {!attachTo && (
        <div className="counts">
          <div><b>{state.captured}</b><small>撮影</small></div>
          <div><b style={{ color: '#fcd34d' }}>{state.processing}</b><small>処理中</small></div>
          <div><b style={{ color: '#86efac' }}>{state.registered}</b><small>登録</small></div>
          <div><b style={{ color: '#fdba74' }}>{state.needsReview}</b><small>要確認</small></div>
          <div><b style={{ color: '#fca5a5' }}>{state.failed}</b><small>失敗</small></div>
        </div>
      )}
      <div className="guide" style={attachTo ? { top: 'calc(env(safe-area-inset-top) + 16px)' } : undefined}>
        {attachTo ? '裏面をかざしてください' : settings.autoCapture || paused ? GUIDANCE_TEXT[guidance] : 'シャッターボタンで撮影してください'}
      </div>
      {!attachTo && settings.pairMode && expectBack && <div className="pairhint">裏面をかざしてください</div>}
      {state.lastMessage && !attachTo && <div className="toast">{state.lastMessage}</div>}

      {status !== 'ready' && (
        <div className="msg"><div>{status === 'starting' ? 'カメラを起動しています…' : error}</div></div>
      )}
      {status === 'ready' && error && (
        <div className="msg" onClick={() => setError('')}><div>{error}<br /><small>タップして閉じる</small></div></div>
      )}

      <div className="controls">
        {!attachTo && (
          <div className="toggles">
            <button className={settings.autoCapture ? 'on' : ''} onClick={() => setSettings({ autoCapture: !settings.autoCapture })}>自動撮影</button>
            <button className={settings.pairMode ? 'on' : ''} onClick={() => { setSettings({ pairMode: !settings.pairMode }); setExpectBack(false); }}>表裏モード</button>
            {settings.pairMode && expectBack && <button onClick={() => setExpectBack(false)}>裏面なし</button>}
            {torch !== null && <button className={torch ? 'on' : ''} onClick={toggleTorch}>ライト</button>}
          </div>
        )}
        <div className="shutter-row">
          {attachTo ? (
            <button className="side-btn" onClick={() => navigate(`/person/${attachTo}`)}><Icon name="close" /><span>やめる</span></button>
          ) : (
            <button className="side-btn" onClick={togglePause} aria-label={paused ? '再開' : '一時停止'}>
              <Icon name={paused ? 'play' : 'pause'} /><span>{paused ? '再開' : '一時停止'}</span>
            </button>
          )}
          <button className="shutter" onClick={() => void capture()} aria-label="手動で撮影" disabled={status !== 'ready'} />
          <label className="side-btn">
            <Icon name="photo" /><span>写真から</span>
            <input type="file" accept="image/*" multiple={!attachTo} hidden onChange={(e) => { void importFiles(e.target.files); e.target.value = ''; }} />
          </label>
        </div>
      </div>
    </div>
  );
}
