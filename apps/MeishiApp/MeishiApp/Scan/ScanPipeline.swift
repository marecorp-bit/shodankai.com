import Foundation
import SwiftData
import UIKit
import Observation
import MeishiCore

/// 撮影 → 保存 → 補正 → OCR → 抽出 → 品質チェック → 再解析 → 登録 を行う処理キュー。
///
/// - 撮影直後に元画像をファイル保存し、DB に「処理中」として記録する（アプリが落ちても画像を失わない）。
/// - 重い処理はバックグラウンドで 1 件ずつ実行し、撮影は止めない。
/// - 起動時に「処理中」のまま残ったものを再投入する。
@MainActor
@Observable
final class ScanPipeline {
    struct Job: Sendable, Hashable {
        let personID: UUID
        let scanID: UUID
        let side: CardSide
        let originalFile: String
    }

    struct SessionCounts {
        var captured = 0
        var registered = 0
        var needsReview = 0
        var failed = 0
    }

    private(set) var counts = SessionCounts()
    private(set) var pending: [Job] = []
    private(set) var current: Job?
    private(set) var lastResultMessage: String?
    @ObservationIgnored private var isRunning = false
    @ObservationIgnored private var context: ModelContext?

    var processingCount: Int { pending.count + (current == nil ? 0 : 1) }
    var queuedPersonIDs: Set<UUID> { Set(pending.map(\.personID) + (current.map { [$0.personID] } ?? [])) }

    func attach(_ context: ModelContext) {
        guard self.context == nil else { return }
        self.context = context
        resumeUnfinished()
    }

    func resetCounts() { counts = SessionCounts() }

    // MARK: - 投入

    /// 撮影した画像を登録して処理キューに入れる。
    /// - Parameter attachTo: 裏面として追加する人物（nil なら新しい人物）
    @discardableResult
    func enqueue(imageData: Data, side: CardSide = .front, attachTo personID: UUID? = nil) -> UUID? {
        guard let context else { return nil }
        let scanID = UUID()
        let file = "\(scanID.uuidString)_orig.jpg"
        do {
            try ImageStore.save(imageData, name: file)
        } catch {
            lastResultMessage = "画像の保存に失敗しました: \(error.localizedDescription)"
            return nil
        }
        let scan = CardScan(side: side, originalFile: file)
        scan.id = scanID
        let person: Person
        if let personID, let existing = DataStore.person(id: personID, in: context) {
            person = existing
        } else {
            person = Person()
            person.status = .processing
            context.insert(person)
        }
        context.insert(scan)
        scan.person = person
        do { try context.save() } catch {
            lastResultMessage = "保存に失敗しました: \(error.localizedDescription)"
        }
        counts.captured += 1
        pending.append(Job(personID: person.id, scanID: scanID, side: side, originalFile: file))
        kick()
        return person.id
    }

    private func resumeUnfinished() {
        guard let context else { return }
        let descriptor = FetchDescriptor<CardScan>(predicate: #Predicate { $0.processed == false })
        let scans = (try? context.fetch(descriptor)) ?? []
        for s in scans.sorted(by: { $0.createdAt < $1.createdAt }) {
            guard let p = s.person else { continue }
            pending.append(Job(personID: p.id, scanID: s.id, side: s.side, originalFile: s.originalFile))
        }
        kick()
    }

    // MARK: - 処理ループ

    private func kick() {
        guard !isRunning, !pending.isEmpty else { return }
        isRunning = true
        Task { await runLoop() }
    }

    private func runLoop() async {
        while !pending.isEmpty {
            let job = pending.removeFirst()
            current = job
            let settings = AppSettings.snapshot()
            let bgTask = UIApplication.shared.beginBackgroundTask(withName: "meishi-ocr")
            let outcome = await Task.detached(priority: .userInitiated) {
                ScanPipeline.process(originalFile: job.originalFile, settings: settings)
            }.value
            apply(job, outcome, settings: settings)
            UIApplication.shared.endBackgroundTask(bgTask)
            current = nil
        }
        isRunning = false
    }

    struct Outcome: Sendable {
        var processedJPEG: Data?
        var attempts: [OCRAttempt] = []
        var chosen: OCRAttempt?
        var error: String?
    }

    /// 画像補正と OCR（バックグラウンドで実行）。
    nonisolated static func process(originalFile: String, settings: AppSettings.Snapshot) -> Outcome {
        autoreleasepool {
            let processor = ImageProcessor.shared
            guard let data = ImageStore.load(originalFile), let original = processor.load(data) else {
                return Outcome(error: "画像を読み込めませんでした")
            }
            let card = processor.detectCard(in: original)
            let evaluator = ScanEvaluator(policy: settings.policy)
            var variants: [ImageProcessor.Variant] = [.standard]
            if settings.retryEnabled {
                // 原因として多い順：薄い文字・暗所 → 輪郭の誤検出 → 向き（縦書き・横向き撮影）
                variants.append(.highContrast)
                if card != nil { variants.append(.uncropped) }
                variants += [.rotatedRight, .rotatedLeft]
            }

            var attempts: [OCRAttempt] = []
            var bestImage: CGImage?
            var bestAttempt: OCRAttempt?
            for v in variants {
                let img = processor.makeVariant(v, original: original, card: card)
                guard let cg = processor.cgImage(img) else { continue }
                let lines = (try? VisionOCR.recognize(cg, options: settings.ocrOptions)) ?? []
                let attempt = evaluator.evaluate(variant: v.rawValue, lines: lines)
                attempts.append(attempt)
                if let best = ScanEvaluator.best(of: [bestAttempt, attempt].compactMap { $0 }), best.variant == attempt.variant {
                    bestAttempt = attempt
                    bestImage = cg
                }
                // 自動登録できる結果が得られたら打ち切る（無意味に繰り返さない）
                if attempt.report.verdict == .autoRegister { break }
                // 氏名・会社名まで取れていれば、残りの条件（トリミングなし・回転）は試さない
                if v != .standard, let b = bestAttempt, !b.card.name.isEmpty, !b.card.company.isEmpty { break }
            }
            guard var chosen = bestAttempt else { return Outcome(attempts: attempts, error: "OCR に失敗しました") }
            // 別条件の自動登録可能な結果と氏名・会社名が食い違う場合は要確認にする
            let others = attempts.filter { $0.variant != chosen.variant && $0.report.verdict == .autoRegister }
            chosen = ScanEvaluator.crossCheck(chosen, against: others)
            let jpeg = bestImage.flatMap { processor.jpegData($0) }
            return Outcome(processedJPEG: jpeg, attempts: attempts, chosen: chosen)
        }
    }

    private func apply(_ job: Job, _ outcome: Outcome, settings: AppSettings.Snapshot) {
        guard let context else { return }
        let scanID = job.scanID
        var d = FetchDescriptor<CardScan>(predicate: #Predicate { $0.id == scanID })
        d.fetchLimit = 1
        guard let scan = try? context.fetch(d).first, let person = scan.person else { return }

        if let jpeg = outcome.processedJPEG {
            let name = "\(job.scanID.uuidString)_proc.jpg"
            if (try? ImageStore.save(jpeg, name: name)) != nil { scan.processedFile = name }
        }
        scan.processed = true
        scan.attemptSummary = outcome.attempts.map { a in
            let v = ImageProcessor.Variant(rawValue: a.variant)?.label ?? a.variant
            return "\(v): \(Self.verdictLabel(a.report.verdict)) (\(String(format: "%.1f", a.report.score)))"
        }.joined(separator: "\n")

        guard let chosen = outcome.chosen else {
            if job.side == .front {
                person.status = .failed
                person.initialVerdictRaw = QualityVerdict.failed.rawValue
                person.issues = [QualityIssue(field: nil, message: outcome.error ?? "読み取りに失敗しました", severity: .error)]
                counts.failed += 1
            }
            try? context.save()
            lastResultMessage = "読み取り失敗（画像は保存済み）"
            return
        }
        scan.ocrText = chosen.rawText
        scan.ocrLinesData = try? JSONEncoder().encode(chosen.lines)
        scan.parsedData = try? JSONEncoder().encode(chosen.card)
        scan.ocrConfidence = Double(chosen.report.ocrConfidence)

        if job.side == .back {
            applyBack(chosen, to: person, context: context)
            try? context.save()
            lastResultMessage = "裏面を追加: \(person.displayName)"
            return
        }

        person.apply(chosen.card)
        person.ocrSnapshot = chosen.card
        var issues = chosen.report.issues
        person.initialVerdictRaw = chosen.report.verdict.rawValue
        // 先に裏面が処理済みなら統合
        if let back = person.scans.first(where: { $0.side == .back && $0.processed }),
           let data = back.parsedData, let backCard = try? JSONDecoder().decode(ParsedCard.self, from: data) {
            var merged = person.asParsedCard
            merged.merge(backCard)
            person.apply(merged)
        }
        DataStore.relinkCompany(for: person, in: context)
        person.refreshDerived()

        var status: CardStatus
        switch chosen.report.verdict {
        case .autoRegister: status = settings.autoRegister ? .registered : .needsReview
        case .needsReview: status = .needsReview
        case .failed: status = .failed
        }
        if status != .failed {
            let dups = DataStore.duplicateMatches(for: person, in: context)
            if !dups.isEmpty {
                person.duplicateCandidateIDs = dups.map(\.id)
                let reason = dups[0].possibleJobChange ? "同姓同名の登録があります（転職・異動の可能性）" : "同一人物の可能性がある登録があります"
                issues.append(QualityIssue(field: nil, message: reason, severity: .error))
                status = .needsReview
            }
        }
        person.issues = issues
        person.status = status
        person.updatedAt = Date()
        switch status {
        case .registered: counts.registered += 1; lastResultMessage = "登録: \(person.displayName)"
        case .needsReview: counts.needsReview += 1; lastResultMessage = "要確認: \(person.displayName)"
        case .failed: counts.failed += 1; lastResultMessage = "読み取り失敗（画像は保存済み）"
        case .processing: break
        }
        try? context.save()
    }

    private func applyBack(_ attempt: OCRAttempt, to person: Person, context: ModelContext) {
        // 表面がまだ処理されていない場合は、表面の処理時に統合する
        guard person.status != .processing else { return }
        var merged = person.asParsedCard
        merged.merge(attempt.card)
        person.update(from: merged, source: "裏面OCR")
        if var snap = person.ocrSnapshot { snap.merge(attempt.card); person.ocrSnapshot = snap }
        DataStore.relinkCompany(for: person, in: context)
        person.refreshDerived()
    }

    static func verdictLabel(_ v: QualityVerdict) -> String {
        switch v {
        case .autoRegister: return "自動登録可"
        case .needsReview: return "要確認"
        case .failed: return "失敗"
        }
    }

    /// 手動で再解析する（要確認画面から）。
    func reprocess(_ person: Person) {
        guard let context else { return }
        for s in person.scans.sorted(by: { ($0.side == .front ? 0 : 1, $0.createdAt) < ($1.side == .front ? 0 : 1, $1.createdAt) }) {
            s.processed = false
            pending.append(Job(personID: person.id, scanID: s.id, side: s.side, originalFile: s.originalFile))
        }
        person.status = .processing
        try? context.save()
        kick()
    }
}
