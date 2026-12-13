// カルーセル1枚（1080×1350）を描画する。文字は画像生成AIではなくフォントで配置する。
import fs from "node:fs";
import path from "node:path";
import type { Slide } from "../posts";

export interface SlideSpec {
  slide: Slide; index: number; total: number; colors: Record<string, string>;
  brandName: string; concept: string; category: string; background: string | null;
}
export const W = 1080, H = 1350;

let fontCache: { name: string; data: Buffer; weight: 400 | 700 | 900; style: "normal" }[] | null = null;
export function fonts() {
  if (fontCache) return fontCache;
  const dir = path.join(process.cwd(), "assets", "fonts");
  const load = (f: string) => fs.readFileSync(path.join(dir, f));
  fontCache = ([400, 700, 900] as const).flatMap((w) => [
    { name: "NotoLatin", data: load(`noto-sans-jp-latin-${w}-normal.woff`), weight: w, style: "normal" as const },
    { name: "NotoSansJP", data: load(`noto-sans-jp-japanese-${w}-normal.woff`), weight: w, style: "normal" as const },
  ]);
  return fontCache;
}

function bgDataUrl(rel: string | null) {
  if (!rel) return null;
  const p = path.join(process.cwd(), ".data", "storage", rel);
  if (!fs.existsSync(p)) return null;
  return `data:image/png;base64,${fs.readFileSync(p).toString("base64")}`;
}

export function SlideImage({ spec }: { spec: SlideSpec }) {
  const { slide: s, colors: c } = spec;
  const dark = s.kind === "cover" || s.kind === "cta";
  const fg = dark ? "#FFFFFF" : c.text;
  const sub = dark ? "rgba(255,255,255,0.78)" : c.muted ?? "#6B7280";
  const bg = bgDataUrl(spec.background);
  const pad = 88;
  const page = `${String(spec.index).padStart(2, "0")} / ${String(spec.total).padStart(2, "0")}`;

  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", position: "relative", fontFamily: "NotoLatin, NotoSansJP",
      backgroundColor: dark ? c.primary : c.background, color: fg }}>
      {bg && <img src={bg} width={W} height={H} style={{ position: "absolute", top: 0, left: 0, width: W, height: H, objectFit: "cover" }} />}
      {bg && <div style={{ position: "absolute", top: 0, left: 0, width: W, height: H, backgroundColor: c.primary, opacity: 0.72 }} />}

      {/* ヘッダー */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: `64px ${pad}px 0` }}>
        <div style={{ display: "flex", fontSize: 30, fontWeight: 900, letterSpacing: 8, color: dark ? "#FFFFFF" : c.primary }}>{spec.brandName}</div>
        <div style={{ display: "flex", fontSize: 24, fontWeight: 700, color: dark ? c.highlight : c.accent, border: `2px solid ${dark ? c.highlight : c.accent}`, borderRadius: 999, padding: "6px 22px" }}>{spec.category}</div>
      </div>

      {/* 本文 */}
      <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, justifyContent: "center", padding: `0 ${pad}px 40px` }}>
        {s.kind === "quote" && <div style={{ display: "flex", fontSize: 200, lineHeight: 1, fontWeight: 900, color: c.accent, marginBottom: -40 }}>“</div>}
        <div style={{ display: "flex", width: 96, height: 10, backgroundColor: dark ? c.highlight : c.accent, marginBottom: 44 }} />
        <div style={{ display: "flex", fontSize: s.kind === "cover" ? 80 : s.kind === "cta" ? 64 : 62, fontWeight: 900, lineHeight: 1.38, whiteSpace: "pre-wrap", color: dark ? "#FFFFFF" : c.primary }}>{s.heading}</div>
        {s.body ? <div style={{ display: "flex", fontSize: s.kind === "cover" ? 36 : 38, fontWeight: 400, lineHeight: 1.8, marginTop: 48, whiteSpace: "pre-wrap", color: dark ? sub : c.text }}>{s.body}</div> : null}
        {s.bullets?.length ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 56, gap: 30 }}>
            {s.bullets.map((b, i) => (
              <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 28 }}>
                <div style={{ display: "flex", width: 58, height: 58, borderRadius: 999, backgroundColor: c.accent, color: "#FFFFFF", fontSize: 30, fontWeight: 900, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{i + 1}</div>
                <div style={{ display: "flex", fontSize: 38, fontWeight: 700, lineHeight: 1.55, paddingTop: 2, color: fg }}>{b}</div>
              </div>
            ))}
          </div>
        ) : null}
        {s.kind === "cover" && spec.total > 1 && <div style={{ display: "flex", marginTop: 72, fontSize: 28, fontWeight: 700, color: c.highlight }}>スワイプして読む →</div>}
        {s.kind === "cta" && <div style={{ display: "flex", marginTop: 64, alignSelf: "flex-start", backgroundColor: c.highlight, color: c.primary, fontSize: 32, fontWeight: 900, borderRadius: 999, padding: "18px 44px" }}>保存して、あとで見返す</div>}
      </div>

      {/* フッター */}
      <div style={{ display: "flex", flexDirection: "column", padding: `0 ${pad}px 60px`, gap: 18 }}>
        {s.note ? <div style={{ display: "flex", fontSize: 22, color: sub, lineHeight: 1.5 }}>{s.note}</div> : null}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: `2px solid ${dark ? "rgba(255,255,255,0.25)" : "rgba(19,41,75,0.15)"}`, paddingTop: 24 }}>
          <div style={{ display: "flex", fontSize: 22, color: sub }}>{spec.concept}</div>
          <div style={{ display: "flex", fontSize: 24, fontWeight: 700, color: sub, letterSpacing: 2 }}>{page}</div>
        </div>
      </div>
    </div>
  );
}
