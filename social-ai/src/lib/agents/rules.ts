// 決定的（ルールベース）の品質チェック。Claude 未接続でも必ず実行される。
import type { Guideline } from "../brand";
import type { Post } from "../posts";

export interface Finding { severity: "error" | "warning" | "info"; field: string; excerpt?: string; issue: string; suggestion?: string; source_url?: string }

// Noto Sans JP（埋め込みフォント）で描画できる文字の範囲。これ以外（絵文字など）はスライドで文字化けする。
const RENDERABLE = /^[ -~ -ÿ‐-⁞℀-⇿∀-⋿①-⓿─-➿　-〿぀-ゟ゠-ヿ㐀-䶿一-鿿豈-﫿＀-￯\n]$/u;
const NUMBER_CLAIM = /[0-9０-９]+(?:[.,．][0-9０-９]+)?\s*(?:%|％|パーセント|倍|社|件|人|名|円|万|億|兆|時間|割|分の|位)/g;
const PLACEHOLDER = /【要執筆】|【要確認】|\{\{|TODO|ＴＯＤＯ|XXX/;
const EMOJI = /\p{Extended_Pictographic}/gu;

export function ruleCheck(post: Pick<Post, "title" | "format" | "slides" | "caption" | "hashtags" | "cta">, guidelines: Guideline[]): { passed: boolean; findings: Finding[] } {
  const f: Finding[] = [];
  const approved = guidelines.filter((g) => g.kind === "approved_fact").map((g) => g.content).join("\n");
  const texts: { field: string; text: string; hasSource: boolean }[] = [
    { field: "タイトル", text: post.title, hasSource: false },
    ...post.slides.flatMap((s, i) => [
      { field: `スライド${i + 1}`, text: [s.heading, s.body, ...(s.bullets ?? [])].join("\n"), hasSource: !!s.note?.trim() },
    ]),
    { field: "キャプション", text: post.caption, hasSource: /出典|参考|引用|出所|https?:\/\//.test(post.caption) },
    { field: "CTA", text: post.cta ?? "", hasSource: false },
  ];

  for (const t of texts) {
    if (PLACEHOLDER.test(t.text)) f.push({ severity: "error", field: t.field, excerpt: t.text.match(PLACEHOLDER)?.[0], issue: "未記入の箇所が残っています", suggestion: "本文を書いてください" });
    for (const g of guidelines) {
      const phrase = g.content.replace(/[〜~]/g, "");
      if ((g.kind === "banned_phrase" || g.kind === "caution_phrase") && phrase && t.text.includes(phrase)) {
        f.push({ severity: g.kind === "banned_phrase" ? "error" : "warning", field: t.field, excerpt: g.content,
          issue: g.kind === "banned_phrase" ? "禁止表現が含まれています" : "注意表現が含まれています", suggestion: g.note ?? undefined });
      }
    }
    for (const m of t.text.matchAll(NUMBER_CLAIM)) {
      if (approved.includes(m[0].trim())) continue;
      if (!t.hasSource) f.push({ severity: "error", field: t.field, excerpt: m[0], issue: "出典のない数値・実績表現です", suggestion: "出典（発行元・公開年）を添えるか、承認済みの事実に登録してください。確認できない場合は削除してください" });
    }
  }

  post.slides.forEach((s, i) => {
    const field = `スライド${i + 1}`;
    const hl = [...s.heading.replace(/\n/g, "")].length;
    if (hl > 28) f.push({ severity: "warning", field, excerpt: s.heading, issue: `見出しが${hl}文字です（目安28文字以内）` });
    if ([...(s.body ?? "")].length > 120) f.push({ severity: "warning", field, issue: `本文が${[...s.body].length}文字です（目安120文字以内）` });
    if ((s.bullets?.length ?? 0) > 5) f.push({ severity: "warning", field, issue: "箇条書きが6項目以上あります（読みにくい）" });
    const all = [s.heading, s.body, ...(s.bullets ?? []), s.note ?? ""].join("");
    const bad = [...new Set([...all].filter((ch) => !RENDERABLE.test(ch)))];
    if (bad.length) f.push({ severity: "error", field, excerpt: bad.join(" "), issue: "画像のフォントで表示できない文字（絵文字・特殊記号）があります", suggestion: "削除するか通常の記号に置き換えてください" });
  });

  if (post.format === "carousel") {
    if (post.slides.length < 2) f.push({ severity: "error", field: "スライド", issue: "カルーセルは2枚以上必要です" });
    if (post.slides.length > 10) f.push({ severity: "warning", field: "スライド", issue: `${post.slides.length}枚あります。読了率を考えると10枚以内を推奨` });
  }
  const capLen = [...post.caption].length;
  if (capLen > 2200) f.push({ severity: "error", field: "キャプション", issue: `キャプションが${capLen}文字です（Instagram の上限 2,200 文字）` });
  if (capLen < 80) f.push({ severity: "warning", field: "キャプション", issue: "キャプションが短すぎます（保存・検索に効く要約を入れる）" });
  if (post.hashtags.length > 30) f.push({ severity: "error", field: "ハッシュタグ", issue: "ハッシュタグは30個までです" });
  else if (post.hashtags.length > 15) f.push({ severity: "warning", field: "ハッシュタグ", issue: "ハッシュタグが多すぎます（5〜15個を推奨）" });
  else if (post.hashtags.length < 3) f.push({ severity: "warning", field: "ハッシュタグ", issue: "ハッシュタグが少なすぎます（5〜15個を推奨）" });
  post.hashtags.forEach((h) => { if (/\s/.test(h) || !h.startsWith("#")) f.push({ severity: "error", field: "ハッシュタグ", excerpt: h, issue: "# で始まり空白を含まない形式にしてください" }); });
  const excl = (post.caption.match(/[!！]/g) ?? []).length;
  if (excl > 3) f.push({ severity: "warning", field: "キャプション", issue: `感嘆符が${excl}個あります（ブランドトーンは落ち着いた文体）` });
  const emoji = (post.caption.match(EMOJI) ?? []).length;
  if (emoji > 3) f.push({ severity: "warning", field: "キャプション", issue: `絵文字が${emoji}個あります（3個以内を推奨）` });
  if (!post.cta?.trim()) f.push({ severity: "warning", field: "CTA", issue: "CTA（保存・相談など次の行動）がありません" });

  return { passed: !f.some((x) => x.severity === "error"), findings: f };
}
