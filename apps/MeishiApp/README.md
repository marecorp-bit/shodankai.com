# 名刺帳（iPhone ネイティブ版・保留中）

> **現在は Web 版（[apps/meishi-web](../meishi-web/)）を主に開発しています。** この iOS ネイティブ版はビルドに Mac が必要なため保留中です。Mac を用意できた場合に使えるよう残しています（Xcode でのビルドは未確認）。

名刺をカメラにかざすだけで、撮影 → 文字認識（OCR）→ 項目分類 → 品質チェック → 保存 が自動で進む、端末内完結の名刺管理アプリです。

- OCR は Apple Vision（端末内処理・無料・従量課金なし）
- データ・画像は iPhone 内にのみ保存（クラウド同期なし、通信コードなし）
- 対応: iPhone / iOS 17 以上（日本語 OCR は iOS 16 以降の Vision が必要）

## フォルダ構成

```
apps/MeishiApp/
├── project.yml          XcodeGen のプロジェクト定義
├── MeishiApp/           iOS アプリ本体（SwiftUI / SwiftData / AVFoundation / Vision）
│   ├── App/             起動・タブ・設定値
│   ├── Models/          SwiftData モデル（人物・会社・業種・タグ・名刺画像・修正履歴）
│   ├── Storage/         画像ファイル保存・DB 操作・読み推定
│   ├── Scan/            カメラ・自動撮影・画像補正・OCR・処理キュー
│   ├── Views/           各画面
│   ├── Backup/          暗号化バックアップ・CSV/VCF/画像出力
│   └── Resources/       Info.plist（生成）・アイコン・プライバシーマニフェスト
├── MeishiCore/          端末に依存しないロジック（Swift Package、単体テスト付き）
└── docs/                実装計画・テスト計画
```

## ビルド手順（Mac が必要）

iOS アプリのビルドには Mac と Xcode が必要です（Windows / Linux ではビルドできません）。

1. Mac に Xcode 16 以降をインストール（App Store、無料）
2. XcodeGen をインストール: `brew install xcodegen`
3. このフォルダでプロジェクトを生成:
   ```sh
   cd apps/MeishiApp
   xcodegen generate
   open MeishiApp.xcodeproj
   ```
4. Xcode で `MeishiApp` ターゲット → Signing & Capabilities → Team に自分の Apple ID を選ぶ
   （Bundle Identifier が重複する場合は `app.meishi.MeishiApp` を任意の名前に変更）
5. iPhone を USB で接続し、実行先に選んで ▶︎（Run）
6. 初回は iPhone の「設定 → 一般 → VPN とデバイス管理」で開発元を信頼する

> カメラを使うため、シミュレーターでは撮影できません（写真から取り込みは可能）。実機で確認してください。

### ロジックの単体テスト

```sh
cd apps/MeishiApp/MeishiCore
swift test
```

Xcode では `MeishiCore/Package.swift` を開いて ⌘U でも実行できます。

## 費用について

| 項目 | 費用 |
|---|---|
| OCR（Apple Vision） | 無料。端末内で処理し、従量課金・通信なし |
| Xcode・XcodeGen | 無料 |
| 自分の iPhone で動かす（無料の Apple ID） | 無料。ただし **7日ごとに Xcode から再インストールが必要** |
| Apple Developer Program | 年額 99 USD（日本では税込 12,980 円前後）。1年間有効な署名・TestFlight 配布が可能。個人利用で7日ごとの再インストールを避けたい場合に必要 |

OCR の利用料は無料ですが、「7日ごとの再インストールなしで使い続ける」には Developer Program（有料）が必要です。

## 主な機能

- **自動連続スキャン**: 四隅検出・安定判定・ピント／明るさ判定のあと自動撮影し、同じ名刺は撮り直さない。OCR は裏で順番に処理し、撮影を止めない
- **画像補正と再解析**: 台形補正 → 自動補正 → OCR。不十分なら「高コントラスト／トリミングなし／90°回転」を順に試し、最も妥当な結果を採用
- **品質チェック**: 氏名・会社名の有無、分類の不自然さ、電話・メール・郵便番号の形式、OCR 信頼度を検証。問題があれば「要確認」に回し、無警告で登録しない
- **表裏**: 表裏モード、または詳細画面から裏面を追加。裏面の情報は空欄を補う形で統合
- **電話帳**: 五十音インデックス（あ〜わ・他）、部分一致検索（電話番号は数字だけでも可）、会社・業種・タグで絞り込み
- **会社管理**: 会社一覧・業種設定・所属人物。表記揺れ（㈱ABC／ABC株式会社など）は候補を提示し、利用者が統合
- **重複検知**: メール・携帯・氏名＋会社で照合。「既存を更新／情報を追加／別人として登録」を選択。転職の可能性も表示
- **バックアップ**: パスワードによる AES-256-GCM 暗号化（PBKDF2 60万回）。画像と DB を 1 ファイルに。復元前に全体を検証
- **出力**: CSV（Excel 対応）、VCF（iPhone 連絡先）、名刺画像フォルダ
- **プライバシー**: Face ID ロック、アプリ切り替え画面での非表示、端末の iCloud バックアップからの除外（任意）
- **精度レポート**: 実際の名刺で、OCR 値と確認後の値を比べて項目別正答率・自動登録率・要確認率を集計

詳細は [docs/PLAN.md](docs/PLAN.md) と [docs/TEST_PLAN.md](docs/TEST_PLAN.md) を参照してください。
