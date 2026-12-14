# MARE Social AI 設計書

作成日: 2026-12-13 ／ 対象: Phase 1（コンテンツ制作システム）

---

## 1. 現状の技術構成（調査結果）

| 項目 | 現状 | 備考 |
|---|---|---|
| GitHub | `marecorp-bit/shodankai.com`（**公開**）、`marecorp-bit/mare-sales-data`（非公開） | shodankai.com は Astro 7 のブログ＋営業エージェント（Claude Code の agents/skills/hooks）。営業データは非公開リポジトリに分離済み |
| Web | Astro 7（静的ブログ） | Next.js のプロジェクトは未確認 |
| Supabase | `inventory-control`（タナロク系と推定）、`uriba-note-saas`（売場ノート）の2プロジェクト。どちらも ap-northeast-1 / Postgres 17 | 同一組織。Social AI 用プロジェクトは未作成 |
| Vercel / Cloudflare | このセッションからは設定を確認できず（リポジトリ内に `vercel.json` / `wrangler.toml` なし） | 担当者に確認が必要 |
| LINE | 公式アカウント「MARE営業レポート」の Messaging API を営業エージェントが利用中（`sales/bin/line-notify.mjs`、broadcast・友だち数上限チェック付き） | Social AI の通知にも同じ方式を流用可能 |
| Claude API / OpenAI / Meta | API キー未設定 | Phase 1 はキー未設定でも動く構成で実装 |

**判断**
- アプリ本体は `shodankai.com/social-ai/`（独立した Next.js パッケージ）に置く。Astro サイトのビルドには影響しない。
  公開リポジトリのため、**秘密情報・生成データ・承認履歴はリポジトリに置かない**（DB に保存、ローカルDBは `.gitignore`）。
  非公開にしたい場合は新規の非公開リポジトリへ移す（ディレクトリごと移動するだけで動く構成）。
- DB は既存2プロジェクトに相乗りしない（製品ごとに障害・権限・RLS を分離するため）。Phase 1 は **PGlite（組み込み Postgres）** で
  同じ SQL マイグレーションを実行し、`DATABASE_URL` を設定すると Supabase に切り替わる。新規 Supabase プロジェクト作成は担当者の承認後。

---

## 2. 推奨アーキテクチャ

```
┌──────────────── Next.js 16（App Router / Vercel） ────────────────┐
│ 管理画面（サーバーコンポーネント＋Server Actions、秘密情報はサーバーのみ）│
│   ダッシュボード / エージェント / 競合 / トレンド / 企画 / 制作 / 承認   │
│   / 投稿管理 / 分析 / ブランド設定                                   │
│ API Route: /api/render/slide（カルーセル画像 PNG 生成, next/og）      │
│            /api/cron/*（GitHub Actions から定期起動・CRON_SECRET） │
├──────────────────────────────────────────────────────────────────┤
│ Orchestrator（src/lib/agents/orchestrator.ts）                     │
│   ワークフロー定義 → 各エージェント実行 → agent_runs に記録          │
│   → 品質ゲート（ファクト・ブランド）→ 承認依頼 → 通知               │
├──────────────────────────────────────────────────────────────────┤
│ データ層 src/lib/db.ts  … PGlite（ローカル）/ Supabase Postgres      │
│ LLM層   src/lib/llm.ts  … Claude API（構造化出力・Web検索）/ 未接続時は明示 │
│ 画像層  src/lib/render  … 文字はプログラム配置（Noto Sans JP, 1080×1350）│
│          src/lib/imagegen … OpenAI 画像生成（文字なし背景のみ, 任意）  │
│ 連携層  instagram / line（Phase 2）                                │
└──────────────────────────────────────────────────────────────────┘
```

- **ワークフローは独自ジョブ管理**（n8n は追加インフラになるため不採用）。Phase 1 は管理画面から手動起動、Phase 2 で GitHub Actions（15分毎の公開確認が必要なため。Vercel Hobby の Cron は1日1回まで）から同じ関数を呼ぶ。
- エージェントは「コードで順序を制御するワークフロー」として実装（各エージェント = 役割別システムプロンプト＋構造化出力のスキーマ）。
  自律ループ型エージェント（Managed Agents）は、コストと誤動作リスクの割に利点が小さいため Phase 1 では採用しない。
- **決定的に判定できるもの（禁止表現・文字数・ハッシュタグ数・数値の出典有無・承認前の公開禁止）はコードで判定**し、LLM の判断と併用する。

---

## 3. 必要な API・外部サービス

| サービス | 用途 | Phase | 状態 | 必要なもの |
|---|---|---|---|---|
| Claude API (`claude-opus-5-5`) | 文章生成・企画・分析・ファクト/ブランドチェック・Web検索（リサーチ） | 1 | **未接続** | `ANTHROPIC_API_KEY` |
| OpenAI Image API | 文字を含まない背景・イメージ画像 | 1（任意） | **未接続** | `OPENAI_API_KEY` |
| Supabase | Postgres / Storage / Auth | 1→2 | 新規プロジェクト未作成（PGlite で代替中） | `DATABASE_URL` ほか |
| Instagram API with Instagram Login（graph.instagram.com v27.0） | 投稿公開・カルーセル・インサイト・コメント | 2〜3 | 実装済み・**MARE アカウント未接続**（トークン待ち） | Instagram プロアカウント、Meta のビジネス型アプリ、`instagram_business_basic` / `instagram_business_content_publish`。自社アカウントのみなら Standard Access で App Review 不要。Facebook ページ不要 |
| LINE Messaging API | 承認依頼・エラー通知 | 2 | 営業用アカウントで稼働中（Social AI 用は未設定） | 既存のプロキシ注入トークンを流用 or 専用チャネル |
| Vercel | ホスティング・Cron | 2 | 未確認 | プロジェクト作成（Root Directory を `social-ai` に） |

2026-12 に Meta 公式ドキュメントで確認：カルーセルは子コンテナ（`is_carousel_item=true`）→親（`media_type=CAROUSEL`）→`media_publish`。画像は公開URLの JPEG のみ（8MB以下、4:5〜1.91:1）。公開数上限は `content_publishing_limit` で毎回確認する。長期トークンは60日で、発行24時間以降に `refresh_access_token` で更新できる（期限切れ後は不可）。他社アカウントを扱う SaaS 化時は Advanced Access（App Review＋ビジネス認証）が必要。

---

## 4. データベース設計

マイグレーション: `db/migrations/0001_init.sql`（Supabase 互換・RLS 付き）。全業務テーブルに `org_id` を持たせ、マルチテナント化に備える。

```
organizations ─┬─ memberships ── users(auth.users と 1:1)
               ├─ brand_profiles（1組織1件: コンセプト・色・フォント・トーン・会社/サービス情報）
               │    └─ brand_guidelines（禁止表現・必須表現・トーン規則・承認済み事例）
               ├─ agents（組織別エージェント設定）── agent_runs（実行履歴・入出力・エラー・トークン・費用）
               ├─ competitor_accounts ── competitor_posts
               ├─ research_reports ── research_sources（URL・公開日・取得日）
               ├─ content_strategies（週/月の戦略・カテゴリ比率）
               │    └─ content_ideas（テーマ・カテゴリ・形式・予定日）
               │         └─ content_posts（キャプション・ハッシュタグ・CTA・スライド構成・ステータス）
               │              ├─ content_post_versions（生成・修正の全履歴）
               │              ├─ content_assets（画像・スライド・生成元・ライセンス）
               │              ├─ content_checks（ファクト/ブランド/機械チェック結果）
               │              ├─ content_approvals（承認・差し戻し・修正指示の履歴, 追記のみ）
               │              ├─ publishing_schedules ── publishing_logs
               │              └─ instagram_insights（投稿単位）
               ├─ instagram_accounts（長期トークンは APP_SECRET で AES-256-GCM 暗号化して保存。60日更新の結果を保持するため。環境変数 IG_ACCESS_TOKEN も可）
               ├─ analytics_reports（週次・月次）
               ├─ notifications
               └─ system_settings（キー/値）
```

**ステータス遷移（content_posts.status）**
`draft → checking → needs_revision ⇄ draft → pending_approval → approved → scheduled → published`
（`rejected` / `failed` あり）。`approved` 以外は publishing_schedules に登録できない制約を **DB トリガーとアプリの両方**で強制。

**RLS**
- 全テーブル RLS 有効。`public.is_org_member(org_id)` / `public.has_org_role(org_id, roles[])` で判定。
- `content_approvals` は承認者ロール（owner/admin/approver）のみ INSERT 可、UPDATE/DELETE 不可（監査証跡）。
- サーバー側（サービスロール）からのアクセスでもアプリ層で必ず `org_id` を条件に付ける（二重防御）。

---

## 5. エージェント間の連携設計

| エージェント | 入力 | 出力（構造化） | 実装状況(Phase 1) |
|---|---|---|---|
| A 統括 Orchestrator | ワークフロー種別 | 各実行の連鎖・品質ゲート判定・承認依頼 | 実装（コード制御） |
| B ブランド戦略 | 投稿案＋ブランド設定 | スコア・違反箇所・修正提案 | 実装（機械判定＋Claude） |
| C 競合リサーチ | 登録済み競合（公開情報） | 傾向・未開拓テーマ・差別化提案 | 実装（Claude Web検索。未接続時は手動登録のみ） |
| D 市場トレンド | 調査テーマ | ニュース要約＋出典URL・公開日 | 実装（Claude Web検索。URLは検索結果に実在したもののみ保存） |
| E マーケ戦略 | リサーチ・過去実績 | 週次方針・カテゴリ比率・KPI | 実装（Claude）／比率は初期仮説 |
| F コンテンツ企画 | 戦略・履歴・テーマ帳 | 週間企画（重複回避） | 実装（比率配分＋重複回避は決定的、肉付けは Claude） |
| G コピーライター | 企画・ブランド | タイトル・本文・スライド文・キャプション・タグ・CTA | 実装（Claude。未接続時は下書き枠のみ） |
| H クリエイティブ | スライド構成 | 1080×1350 PNG（文字はプログラム配置） | 実装（OpenAI 背景は任意） |
| I ファクトチェック | 投稿案 | 主張ごとの判定・要確認箇所 | 実装（機械判定＋Claude Web検索） |
| J 動画クリエイター | 企画 | リール台本・シーン・テロップ | 実装（台本まで。動画生成 API は将来） |
| K 投稿管理 | 承認済み投稿 | 予約・公開ログ | 実装済み（公開直前に承認ハッシュ照合・上限確認・再試行・エラー記録） |
| L コミュニティ管理 | コメント・DM | 分類・返信案 | Phase 2（自動送信はしない設計） |
| M データ分析 | インサイト | 週次/月次レポート | Phase 3 |

**週次フロー（Orchestrator）**
月: C 競合 → D トレンド → E 戦略 → F 企画（週間カレンダー）
火〜金: G 文章 → H 画像 → I ファクト → B ブランド →（不合格なら G に差し戻し1回）→ 承認依頼 → 人間が承認 → K 予約
日: M インサイト → 分析 → 翌週 E に反映

すべての実行は `agent_runs` に入力・出力・エラー・トークン・概算費用を保存。ブランド方針（brand_profiles / guidelines）を変更できるのは人間のみ（エージェントは提案のみ）。

---

## 6. 開発フェーズ

| Phase | 内容 | 本リリースでの状態 |
|---|---|---|
| 1 | ブランド設定、エージェント基盤、競合・トレンド調査、企画、文章・画像生成、ファクトチェック、プレビュー、承認、履歴 | **実装**（外部 API 未接続部分は画面上に明示） |
| 2 | Meta API 接続、予約、自動公開、エラー管理・再試行、LINE 通知、Vercel Cron | 画面と DB は用意、連携は未実装 |
| 3 | インサイト取得、自動レポート、競合比較、改善提案の次週反映 | 画面と DB は用意、連携は未実装 |
| 4 | 複数企業、組織別設定、利用量・プラン・課金 | DB は org 単位で設計済み |

---

## 7. 概算 API 利用コスト（月額・目安）

前提: 週4投稿（月約17投稿）、各投稿の再生成1回、週次リサーチ。Claude Opus 5.5 = 入力 $4 / 出力 $20（100万トークンあたり）。
Web 検索は検索1回あたり課金（2026-12時点の料金は要確認。目安 $10/1,000回）。為替 1ドル=150円で概算。

| 項目 | 1回あたり概算 | 月間 | 月額 |
|---|---|---|---|
| 投稿文章生成（入力6k/出力3k） | 約$0.08 | 34回 | 約$2.7 |
| ファクト＋ブランドチェック（Web検索3回含む） | 約$0.12 | 34回 | 約$4.1 |
| 週次リサーチ（競合＋トレンド、検索20回） | 約$0.8 | 4回 | 約$3.2 |
| 戦略＋企画 | 約$0.15 | 4回 | 約$0.6 |
| OpenAI 画像（背景のみ、任意） | 約$0.04〜0.2 | 20枚 | 約$1〜4 |
| **API 合計** | | | **約$12〜15（2,000円前後）** |
| Supabase（新規プロジェクト） | | | Pro 組織なら追加コンピュート約$10 |
| Vercel | | | 商用利用は Pro（$20/人） |
| Meta API / LINE（月200通まで無料枠） | | | 0円〜 |

※ 実測値は `agent_runs` に記録されるトークン数から管理画面で確認できる（概算費用列）。上記は見積もりで実測ではない。

---

## 8. 実装上のリスクと対策

| リスク | 対策 |
|---|---|
| 事実と異なる内容・実績の捏造 | 実績・数値はブランド設定の「承認済み事例」にあるものだけ使用可。数値の出典なしは機械判定でブロック。ファクトチェック不合格は承認依頼に進めない |
| 承認前の誤投稿 | 承認済み以外は予約不可（DBトリガー＋アプリ）。Phase 2 の公開処理も公開直前に承認レコードと内容ハッシュを照合 |
| 日本語の文字化け・誤字 | 画像の文字は生成AIに描かせずフォント（Noto Sans JP, OFL）で配置。生成前に未対応文字を検出 |
| 画像の権利 | 生成画像・素材は `content_assets` に生成元・ライセンス・プロンプトを記録。外部素材は利用条件の記入を必須化 |
| Meta の審査 | 自社アカウントのみは Standard Access で審査不要。SaaS 化（他社アカウント）時に Advanced Access の審査が必要 |
| API 利用制限 | 公開数の上限・レート制限を投稿管理エージェントで管理し、超過時は翌枠へ繰り越し |
| 公開リポジトリへの情報流出 | 秘密情報は環境変数のみ。生成データは DB（`.data/` は gitignore） |
| プロンプトインジェクション（Web・コメント由来） | 調査結果は「データ」として渡し、指示として扱わない旨をシステムプロンプトに明記。コメント返信は自動送信しない |
| AI らしい不自然な文章 | 禁止表現リスト（「〜しましょう！」の多用、誇大表現など）を機械判定、ブランドチェックで具体性を評価 |
| コスト超過 | 実行ごとの概算費用を記録、月次上限（`system_settings.monthly_budget_usd`）を超えたら LLM 実行を停止 |
