import "server-only";
import { q, one } from "./db";

export interface Category { key: string; label: string; ratio: number }
export interface Service { key: string; name: string; summary: string; facts: string[] }
export interface Brand {
  id: string; brand_name: string; concept: string; philosophy: string[]; vision: string | null;
  colors: Record<string, string>; fonts: Record<string, string>; logo_url: string | null; tone: string | null;
  target_audience: string[]; goals: string[]; company_info: Record<string, string>; services: Service[];
  category_mix: Category[]; theme_bank: Record<string, string[]>; updated_at: string;
}
export interface Guideline { id: string; kind: string; content: string; note: string | null; active: boolean }

export async function loadBrand(orgId: string) {
  const brand = await one<Brand>("select * from public.brand_profiles where org_id=$1", [orgId]);
  if (!brand) throw new Error("ブランド設定がありません");
  const guidelines = await q<Guideline>("select * from public.brand_guidelines where org_id=$1 and active order by kind, created_at", [orgId]);
  return { brand, guidelines };
}

export const categoryLabel = (brand: Brand, key: string) => brand.category_mix.find((c) => c.key === key)?.label ?? key;

/** プロンプトに渡すブランド情報（変更頻度が低いので先頭に置く） */
export function brandBrief(brand: Brand, guidelines: Guideline[]) {
  const g = (k: string) => guidelines.filter((x) => x.kind === k).map((x) => `- ${x.content}${x.note ? `（${x.note}）` : ""}`).join("\n") || "- なし";
  return `# ブランド: ${brand.brand_name}
コンセプト: ${brand.concept}
目指す姿: ${brand.vision ?? ""}
基本思想:
${brand.philosophy.map((p) => `- ${p}`).join("\n")}
文章トーン: ${brand.tone ?? ""}
ターゲット: ${brand.target_audience.join("、")}
運用目的（優先順）: ${brand.goals.join(" / ")}
会社情報: ${JSON.stringify(brand.company_info)}
サービス:
${brand.services.map((s) => `- ${s.name}: ${s.summary}${s.facts?.length ? `\n  承認済みの事実: ${s.facts.join(" / ")}` : "\n  承認済みの事実: なし（実績・数値・導入効果は書かない）"}`).join("\n")}
投稿カテゴリ: ${brand.category_mix.map((c) => `${c.key}=${c.label}(${c.ratio}%)`).join(", ")}

## 承認済みの事実（これ以外の実績・数値は書かない）
${g("approved_fact")}
## 禁止表現
${g("banned_phrase")}
## 注意表現
${g("caution_phrase")}
## 必須ルール
${g("required_rule")}
## トーン規則
${g("tone_rule")}`;
}
