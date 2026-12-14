# 自動運用を始める手順

公開されるのは **管理画面で人が承認した投稿だけ** です。承認すると企画の予定日 19:00（日本時間）に自動予約され、予約時刻を過ぎると15分以内に公開されます。

## 1. Instagram のトークンを発行する（MARE 担当者）
1. https://developers.facebook.com/apps で「アプリを作成」→ 種類「ビジネス」
2. アプリに「Instagram」を追加 →「Instagram ビジネスログインによる API 設定」
3. 「アカウントを追加」で MARE の Instagram（プロアカウント）にログイン
4. アカウント横の「トークンを生成」→ 表示された長期トークン（60日）をコピー
5. 管理画面「Instagram・自動運用」に貼り付けて「検証して保存」（暗号化して保存。以後は自動更新）

※ 自社アカウントだけを運用する場合、App Review は不要です（Standard Access）。

## 2. 環境変数（Vercel）
`.env.example` を参照。最低限：`DATABASE_URL`（Supabase）、`ADMIN_PASSWORD`、`APP_SECRET`、`CRON_SECRET`、`PUBLIC_BASE_URL`、`ANTHROPIC_API_KEY`。
LINE 通知を使う場合は `LINE_NOTIFY=1` と `LINE_CHANNEL_ACCESS_TOKEN`。

## 3. 定期実行（GitHub Actions）
リポジトリの Settings → Secrets に `APP_URL`（=PUBLIC_BASE_URL）と `CRON_SECRET` を登録。`.github/workflows/autopilot.yml` が以下を実行します。

| ジョブ | 時刻（日本時間） | 内容 |
|---|---|---|
| publish | 15分ごと | 予約時刻を過ぎた承認済み投稿を公開（承認時の内容ハッシュと一致する場合のみ） |
| daily | 毎日 7:10 | 3日以内に予定の企画を制作 → 自動チェック → 承認依頼 → LINE で通知 |
| weekly | 木曜 10:10 | 翌週の戦略・企画を作成 |
| token | 毎日 12:20 | トークン更新・接続確認（期限7日前から LINE で警告） |

## 4. 管理画面で有効化
「Instagram・自動運用 > 運用設定」で「自動運用を有効にする」をオン。公開時刻・1日の制作数も設定できます。
