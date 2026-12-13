"use client";
import { useState } from "react";
import type { Slide } from "@/lib/posts";

const KINDS: Record<Slide["kind"], string> = { cover: "表紙", point: "要点", list: "箇条書き", quote: "言葉・問い", cta: "締め・CTA" };

export function SlideEditor({ initial }: { initial: Slide[] }) {
  const [slides, setSlides] = useState<Slide[]>(initial);
  const upd = (i: number, patch: Partial<Slide>) => setSlides(slides.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: number) => { const a = [...slides]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); setSlides(a); };
  return (
    <div>
      <input type="hidden" name="slides_json" value={JSON.stringify(slides)} />
      {slides.map((s, i) => (
        <div key={i} className="slide-editor">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong style={{ flex: "none" }}>スライド {i + 1}</strong>
            <select value={s.kind} onChange={(e) => upd(i, { kind: e.target.value as Slide["kind"] })} style={{ flex: "none", width: 130 }}>
              {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <span style={{ flex: "none" }} className="row">
              <button type="button" className="btn btn-ghost btn-sm" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={i === slides.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setSlides(slides.filter((_, j) => j !== i))}>削除</button>
            </span>
          </div>
          <label>見出し（{[...s.heading.replace(/\n/g, "")].length}/28・改行で行を分けられます）</label>
          <textarea value={s.heading} onChange={(e) => upd(i, { heading: e.target.value })} style={{ minHeight: 44 }} />
          <label>本文（{[...(s.body ?? "")].length}/120）</label>
          <textarea value={s.body} onChange={(e) => upd(i, { body: e.target.value })} style={{ minHeight: 60 }} />
          <label>箇条書き（1行1項目）</label>
          <textarea value={(s.bullets ?? []).join("\n")} onChange={(e) => upd(i, { bullets: e.target.value.split("\n").filter((x, k, a) => x.trim() || k < a.length - 1) })} style={{ minHeight: 50 }} />
          <label>出典・補足</label>
          <input value={s.note} onChange={(e) => upd(i, { note: e.target.value })} placeholder="例: 出典: 中小企業庁「2026年版 中小企業白書」" />
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSlides([...slides, { kind: "point", heading: "", body: "", bullets: [], note: "" }])}>＋ スライドを追加</button>
    </div>
  );
}
