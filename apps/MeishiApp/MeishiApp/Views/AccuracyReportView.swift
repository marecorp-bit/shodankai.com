import SwiftUI
import SwiftData
import MeishiCore

/// 読み取り精度レポート。
///
/// 実際の名刺で測るための画面。OCR が抽出した値（ocrSnapshot）と、利用者が確認・修正した最終値を比較する。
/// 「確認済み」の名刺だけを正答率の母数にする（未確認の名刺は正解が分からないため）。
/// テスト条件ごとの集計は「テスト:縦書き」のように「テスト:」で始まるタグで行う。
struct AccuracyReportView: View {
    @Environment(\.modelContext) private var context
    @Environment(ScanPipeline.self) private var pipeline
    @Query private var people: [Person]
    @State private var integrity: DataStore.IntegrityReport?

    private func stats(for group: [Person]) -> AccuracyStats {
        var s = AccuracyStats()
        for p in group where !p.initialVerdictRaw.isEmpty {
            s.scanned += 1
            switch QualityVerdict(rawValue: p.initialVerdictRaw) {
            case .autoRegister: s.autoRegistered += 1
            case .needsReview: s.needsReview += 1
            case .failed: s.failed += 1
            case nil: break
            }
            if p.verified, let snap = p.ocrSnapshot { s.add(ocr: snap, confirmed: p.asParsedCard) }
        }
        return s
    }

    private var testGroups: [(String, [Person])] {
        let tagged = Dictionary(grouping: people.flatMap { p in p.tags.filter { $0.name.hasPrefix("テスト:") }.map { ($0.name, p) } }, by: { $0.0 })
        return tagged.map { ($0.key, $0.value.map(\.1)) }.sorted { $0.0 < $1.0 }
    }

    var body: some View {
        List {
            Section {
                statsRows(stats(for: people))
            } header: { Text("全体") } footer: {
                Text("正答率は「確認済み」の名刺について、OCR の抽出値が修正されずに残った割合です。名刺を開いて内容を確認し「保存」または「確認済みにする」を押すと集計に入ります。")
            }
            ForEach(testGroups, id: \.0) { name, group in
                Section(name) { statsRows(stats(for: group)) }
            }
            Section {
                if let r = integrity {
                    LabeledContent("人物レコード", value: "\(r.people)")
                    LabeledContent("名刺画像（面）", value: "\(r.scans)")
                    row("処理が止まったもの", r.stuckProcessing)
                    row("元画像の欠損", r.missingOriginals)
                    row("補正画像の欠損", r.missingProcessed)
                    LabeledContent("参照されていない画像ファイル", value: "\(r.orphanFiles)")
                    Label(r.isHealthy ? "データ欠損はありません" : "問題があります", systemImage: r.isHealthy ? "checkmark.seal" : "xmark.octagon")
                        .foregroundStyle(r.isHealthy ? .green : .red)
                }
                Button("整合性をチェック") { integrity = DataStore.checkIntegrity(in: context, ignoringQueued: pipeline.queuedPersonIDs) }
                Button("スキャン画面の件数をリセット") { pipeline.resetCounts() }
            } header: { Text("連続取り込みテスト") } footer: {
                Text("100枚以上の連続スキャン後に、スキャン画面の「撮影」件数とレコード数を比べ、欠損・重複撮影がないか確認します。")
            }
        }
        .navigationTitle("精度レポート")
        .onAppear { integrity = DataStore.checkIntegrity(in: context, ignoringQueued: pipeline.queuedPersonIDs) }
    }

    @ViewBuilder
    private func statsRows(_ s: AccuracyStats) -> some View {
        LabeledContent("スキャン数", value: "\(s.scanned)")
        rate("氏名", s.name.rate, s.name.total, target: 0.95)
        rate("会社名", s.company.rate, s.company.total, target: 0.95)
        rate("電話番号", s.phone.rate, s.phone.total, target: 0.97)
        rate("メール", s.email.rate, s.email.total, target: 0.97)
        rate("項目分類", s.classification.rate, s.classification.total, target: 0.90)
        rate("自動登録率", s.autoRegisterRate, s.scanned, target: 0.75)
        rate("要確認率", s.reviewRate, s.scanned, target: 0.25, lowerIsBetter: true)
    }

    private func rate(_ label: String, _ value: Double?, _ n: Int, target: Double, lowerIsBetter: Bool = false) -> some View {
        LabeledContent {
            if let value {
                let ok = lowerIsBetter ? value <= target : value >= target
                Text("\(Int((value * 100).rounded()))%（n=\(n)）")
                    .foregroundStyle(ok ? Color.green : Color.orange)
            } else {
                Text("データなし").foregroundStyle(.secondary)
            }
        } label: {
            VStack(alignment: .leading) {
                Text(label)
                Text("目標 \(lowerIsBetter ? "≦" : "≧")\(Int(target * 100))%").font(.caption2).foregroundStyle(.secondary)
            }
        }
    }

    private func row(_ label: String, _ n: Int) -> some View {
        LabeledContent(label) { Text("\(n)").foregroundStyle(n == 0 ? Color.primary : Color.red) }
    }
}
