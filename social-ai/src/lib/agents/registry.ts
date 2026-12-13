// エージェント定義（初期値）。組織ごとの設定は agents テーブルに保存される。
export interface AgentDef {
  key: string;
  letter: string;
  name: string;
  role: string;
  responsibilities: string[];
  phase: number;
  runnable: boolean; // 管理画面から個別実行できるか
}

export const AGENTS: AgentDef[] = [
  { key: "orchestrator", letter: "A", name: "統括エージェント", role: "全エージェントのタスク振り分け・実行順序・品質ゲート・承認依頼を管理する", phase: 1, runnable: false,
    responsibilities: ["タスク振り分け", "実行順序の管理", "進捗管理", "ブランド方針との整合性確認", "エラー検知", "人間への承認依頼", "最終成果物の管理"] },
  { key: "brand", letter: "B", name: "ブランド戦略エージェント", role: "投稿がMAREの理念・世界観・言葉遣いと合致しているか判定する", phase: 1, runnable: false,
    responsibilities: ["理念・価値観の管理", "世界観の維持", "方向性との合致確認", "発信テーマの一貫性", "表現・言葉遣いの統一"] },
  { key: "competitor", letter: "C", name: "競合リサーチエージェント", role: "登録された同業・関連企業の公開情報を調べ、差別化の余地を見つける", phase: 1, runnable: true,
    responsibilities: ["競合アカウント調査（公開情報のみ）", "優れた投稿事例の収集", "形式・デザイン・テーマ分析", "競合が扱っていないテーマの発見"] },
  { key: "trend", letter: "D", name: "市場・トレンドリサーチエージェント", role: "中小企業DX・AI・地方創生・補助金などの最新動向を出典付きで集める", phase: 1, runnable: true,
    responsibilities: ["中小企業DXの動向", "AI技術の動向", "地方創生ニュース", "補助金・支援制度", "出典・公開日・URLの保存"] },
  { key: "strategy", letter: "E", name: "マーケティング戦略エージェント", role: "調査結果と実績から週次の方針・カテゴリ配分・KPIを立てる", phase: 1, runnable: true,
    responsibilities: ["ターゲット分析", "カテゴリー設計", "投稿頻度の提案", "保存・シェア・問い合わせ獲得戦略", "次週施策の立案"] },
  { key: "planner", letter: "F", name: "コンテンツ企画エージェント", role: "戦略に沿って週間・月間の投稿企画を作る（過去投稿と重複させない）", phase: 1, runnable: true,
    responsibilities: ["週間・月間企画", "テーマ・カテゴリ決定", "カルーセル／リール／ストーリー構成", "シリーズ企画", "履歴参照による重複回避"] },
  { key: "copywriter", letter: "G", name: "コピーライターエージェント", role: "企画からスライド文・キャプション・ハッシュタグ・CTAを書く", phase: 1, runnable: false,
    responsibilities: ["タイトル", "本文", "キャプション", "ハッシュタグ", "CTA", "リール台本", "ストーリー文章"] },
  { key: "creative", letter: "H", name: "クリエイティブエージェント", role: "1080×1350 のカルーセル画像を統一デザインで制作する（文字はプログラム配置）", phase: 1, runnable: false,
    responsibilities: ["投稿画像・カルーセル", "図解", "ブランドビジュアル", "文字化けチェック", "素材ライセンス記録"] },
  { key: "factcheck", letter: "I", name: "ファクトチェックエージェント", role: "数値・統計・引用・実績・サービス説明の正確性を確認する", phase: 1, runnable: false,
    responsibilities: ["数値・統計の確認", "引用元・URL確認", "最新性の確認", "誤解を招く表現の確認", "実績・サービス説明の正確性"] },
  { key: "video", letter: "J", name: "動画クリエイターエージェント", role: "リールの企画・台本・シーン構成・テロップ案を作る", phase: 1, runnable: false,
    responsibilities: ["リール企画", "動画台本", "シーン構成", "ナレーション原稿", "テロップ案", "（将来）動画生成API連携"] },
  { key: "publisher", letter: "K", name: "投稿管理エージェント", role: "承認済み投稿のみを予約・公開し、結果とエラーを記録する", phase: 2, runnable: false,
    responsibilities: ["投稿スケジュール管理", "投稿予約", "Instagram API連携", "公開結果の記録", "エラー検知・再試行"] },
  { key: "community", letter: "L", name: "コミュニティ管理エージェント", role: "コメント・DMを分類し返信案を作る（自動送信はしない）", phase: 2, runnable: false,
    responsibilities: ["コメント・DM確認", "問い合わせ分類", "返信案作成", "営業につながる問い合わせの通知"] },
  { key: "analytics", letter: "M", name: "データ分析・改善エージェント", role: "インサイトを分析し週次・月次レポートと改善提案を作る", phase: 3, runnable: false,
    responsibilities: ["リーチ・インプレッション・保存・シェア分析", "プロフィールアクセス・フォロワー推移", "カテゴリー別成果比較", "週次・月次レポート"] },
];

export const agentDef = (key: string) => AGENTS.find((a) => a.key === key);
