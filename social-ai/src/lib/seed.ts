// 初回起動時に MARE の組織・ブランド設定・エージェント設定を投入する（データが無い場合のみ）。
// ここに書くのは要件定義書に記載された MARE の公式情報のみ。実績・数値は書かない。
import { AGENTS } from "./agents/registry";

type D = { query<T = any>(t: string, p?: unknown[]): Promise<T[]>; kind: string };

export const LOCAL_USER_ID = "00000000-0000-4000-8000-000000000001";
export const DEFAULT_ORG_SLUG = "mare";

export const CATEGORIES = [
  { key: "philosophy", label: "MAREの理念・信念", ratio: 20 },
  { key: "local_issues", label: "地域企業の課題と可能性", ratio: 20 },
  { key: "product", label: "プロダクト開発", ratio: 20 },
  { key: "local_value", label: "地域資源の価値化", ratio: 15 },
  { key: "knowledge", label: "DX・AI・ビジネス知識", ratio: 15 },
  { key: "people", label: "MAREの活動・人", ratio: 10 },
];

const THEME_BANK: Record<string, string[]> = {
  philosophy: ["なぜMAREを立ち上げたのか", "地域にはまだ眠っている価値がある", "DXは目的ではなく手段", "テクノロジーで地域企業の可能性を広げる", "地域と未来をつなぐ、価値の接続点"],
  local_issues: ["紙とExcelに依存する業務の問題", "人手不足と業務効率化", "現場の属人化", "デジタル化が進まない理由", "DXに失敗する企業の共通点"],
  product: ["タナロクの開発背景", "売場ノートの開発背景", "現場の声から生まれた機能", "開発中の画面紹介", "実際の業務改善事例"],
  local_value: ["地域の隠れた名産品", "地域産品の新しい販路", "地域企業の魅力", "地域企業同士の連携"],
  knowledge: ["AIで変わる中小企業の仕事", "中小企業のDX入門", "業務改善の考え方", "最新技術の活用方法"],
  people: ["企業訪問", "商談", "地域企業との取り組み", "開発の裏側", "挑戦や失敗から得た学び"],
};

export async function seedIfEmpty(d: D) {
  const exists = await d.query("select 1 from public.organizations limit 1");
  if (exists.length) return;

  const [org] = await d.query<{ id: string }>(
    "insert into public.organizations(slug, name) values ($1, $2) returning id", [DEFAULT_ORG_SLUG, "MARE"]);
  if (d.kind === "pglite") {
    await d.query("insert into auth.users(id, email) values ($1, null) on conflict do nothing", [LOCAL_USER_ID]);
    await d.query("insert into public.users(id, display_name) values ($1, $2)", [LOCAL_USER_ID, "MARE担当者"]);
    await d.query("insert into public.memberships(org_id, user_id, role) values ($1, $2, 'owner')", [org.id, LOCAL_USER_ID]);
  }

  await d.query(
    `insert into public.brand_profiles(org_id, brand_name, concept, philosophy, vision, colors, fonts, tone, target_audience, goals, company_info, services, category_mix, theme_bank)
     values ($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7::jsonb,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb)`,
    [
      org.id, "MARE", "地域と未来をつなぐ、価値の接続点",
      JSON.stringify([
        "地域には、まだ十分に価値化されていない資源がある。",
        "DXは目的ではなく、企業の課題を解決するための手段である。",
        "テクノロジーを導入すること自体に価値があるのではなく、現場や事業が変わることに意味がある。",
        "地域企業が持つ技術、商品、人、歴史、経験を新しい価値につなげる。",
        "大企業だけでなく、中小企業にも高度な経営・IT・マーケティングの支援を届ける。",
        "地域企業の可能性を最大化する。",
      ]),
      "地域企業の価値を発掘し、テクノロジーや発想によって新たな可能性につなげる。現場に入り込み、課題発見から実装・改善まで伴走する。",
      JSON.stringify({ primary: "#13294B", accent: "#2A9D8F", highlight: "#E9C46A", background: "#F7F5F0", text: "#1B1F24", muted: "#6B7280" }),
      JSON.stringify({ heading: "Noto Sans JP 900", body: "Noto Sans JP 400/700", note: "画像の文字はプログラムで配置（生成AIに文字を描かせない）" }),
      "落ち着いた知的なビジネス文体。です・ます調。抽象的な精神論で終わらせず、現場の具体例・実務で使える視点を必ず入れる。煽り・誇張・過度な感嘆符や絵文字は使わない。売り込みより『MAREは何を考え、何を実現しようとしているか』を伝える。",
      JSON.stringify(["中小企業の経営者", "地域企業の代表者", "事業責任者", "地域の卸売業者・製造業者", "自治体・地域支援機関", "地域産品に関わる事業者"]),
      JSON.stringify(["MAREの認知度向上", "ブランドイメージの構築", "地域企業の経営者・事業責任者からの信頼獲得", "DX・業務改善に関する相談や問い合わせの獲得", "協業先・パートナー企業の開拓", "タナロク・売場ノートなどのサービス認知と契約獲得"]),
      JSON.stringify({ name: "MARE", business: "地域企業の価値を発掘し、テクノロジーや発想によって新たな可能性につなげる事業体", direction: "現場に入り込み、課題発見から実装・改善まで伴走する（既存コンサルの模倣ではない）", contact_cta: "プロフィールのリンクから相談を受け付けています" }),
      JSON.stringify([
        { key: "tanaroku", name: "タナロク", summary: "水産加工会社などの生産・在庫・出荷・帳票・HACCP関連業務のDX化を支援するシステム", facts: [] },
        { key: "uribanote", name: "売場ノート", summary: "卸売企業向けの売場の販売・売上管理アプリ", facts: [] },
        { key: "local_value", name: "地域資源価値化プロジェクト", summary: "地域産品や地域企業の価値を再発見し、新しい販路や事業機会につなげる取り組み", facts: [] },
        { key: "dx", name: "DX伴走支援", summary: "企業の課題発見、業務改善、IT導入、仕組みづくり", facts: [] },
      ]),
      JSON.stringify(CATEGORIES),
      JSON.stringify(THEME_BANK),
    ],
  );

  const guidelines: [string, string, string | null][] = [
    ["banned_phrase", "業界初", "根拠なしに使わない"],
    ["banned_phrase", "No.1", "根拠なしに使わない"],
    ["banned_phrase", "日本一", "根拠なしに使わない"],
    ["banned_phrase", "絶対に", "断定・誇張"],
    ["banned_phrase", "必ず成果が出る", "成果保証の表現"],
    ["banned_phrase", "誰でも簡単に", "誇張"],
    ["banned_phrase", "革命的", "誇張"],
    ["caution_phrase", "いかがでしたか", "AI・まとめサイト的な定型句"],
    ["caution_phrase", "〜しましょう！", "感嘆符付きの呼びかけの多用"],
    ["caution_phrase", "魅力的", "具体性のない形容"],
    ["caution_phrase", "様々な", "具体例に置き換える"],
    ["caution_phrase", "重要です", "なぜ重要かを具体的に書く"],
    ["required_rule", "実績・導入効果・数値は『承認済みの事実』に登録されたものだけを書く", null],
    ["required_rule", "統計・外部データには出典（発行元・公開年）を明記する", null],
    ["required_rule", "他社の投稿・文章・デザインを模倣しない", null],
    ["tone_rule", "1スライド1メッセージ。見出しは28文字以内、本文は120文字以内", null],
    ["tone_rule", "抽象論だけで終わらせず、現場の具体的な場面を1つ以上入れる", null],
    ["visual_rule", "配色はブランドカラーのみ。フォントは Noto Sans JP。余白は左右80px以上", null],
  ];
  for (const [kind, content, note] of guidelines) {
    await d.query("insert into public.brand_guidelines(org_id, kind, content, note) values ($1,$2,$3,$4)", [org.id, kind, content, note]);
  }

  for (const a of AGENTS) {
    await d.query(
      "insert into public.agents(org_id, key, name, role_summary, responsibilities, phase) values ($1,$2,$3,$4,$5::jsonb,$6)",
      [org.id, a.key, a.name, a.role, JSON.stringify(a.responsibilities), a.phase]);
  }

  const settings: [string, unknown][] = [
    ["monthly_budget_usd", 30],
    ["posts_per_week", 4],
    ["claude_model", process.env.CLAUDE_MODEL || "claude-opus-5-5"],
    ["use_ai_backgrounds", false],
    ["autopilot_enabled", false],          // 自動運用（cron）のマスタースイッチ
    ["auto_schedule_on_approval", true],   // 人が承認したら予定日の公開時刻で自動予約
    ["publish_time", "19:00"],             // 日本時間
    ["daily_produce_limit", 2],            // 1日に自動制作する投稿数の上限
    ["produce_days_ahead", 3],             // 予定日の何日前から制作するか
  ];
  for (const [k, v] of settings) {
    await d.query("insert into public.system_settings(org_id, key, value) values ($1,$2,$3::jsonb)", [org.id, k, JSON.stringify(v)]);
  }
  await d.query("insert into public.instagram_accounts(org_id) values ($1)", [org.id]);
}
