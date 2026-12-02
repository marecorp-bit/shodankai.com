import Foundation

/// 1 回の OCR 試行の結果。
public struct OCRAttempt: Codable, Sendable {
    /// 試行した画像処理の名前（例: "standard", "highContrast", "rotated90"）
    public var variant: String
    public var lines: [OCRLine]
    public var card: ParsedCard
    public var report: QualityReport

    public init(variant: String, lines: [OCRLine], card: ParsedCard, report: QualityReport) {
        self.variant = variant; self.lines = lines; self.card = card; self.report = report
    }

    public var rawText: String { lines.map(\.text).joined(separator: "\n") }
}

/// 解析・検証・再解析結果の比較をまとめたもの。
public struct ScanEvaluator: Sendable {
    public var parser = CardParser()
    public var checker: QualityChecker

    public init(policy: QualityPolicy = QualityPolicy()) {
        self.checker = QualityChecker(policy: policy)
    }

    public func evaluate(variant: String, lines: [OCRLine]) -> OCRAttempt {
        let card = parser.parse(lines)
        let report = checker.assess(card, lines: lines)
        return OCRAttempt(variant: variant, lines: lines, card: card, report: report)
    }

    /// 自動登録可能な結果を優先し、その中でスコアが最も高いものを採用する。
    public static func best(of attempts: [OCRAttempt]) -> OCRAttempt? {
        func rank(_ v: QualityVerdict) -> Int { v == .autoRegister ? 2 : (v == .needsReview ? 1 : 0) }
        return attempts.max { a, b in
            if rank(a.report.verdict) != rank(b.report.verdict) { return rank(a.report.verdict) < rank(b.report.verdict) }
            return a.report.score < b.report.score
        }
    }

    /// 2 つの試行で氏名・会社名が食い違う場合、その旨を問題として追加する。
    /// （どちらかが誤認識の可能性があるため、無警告で登録しない）
    public static func crossCheck(_ chosen: OCRAttempt, against others: [OCRAttempt]) -> OCRAttempt {
        var result = chosen
        for o in others where o.report.verdict != .failed {
            for (field, a, b) in [(CardField.name, chosen.card.name, o.card.name), (.company, chosen.card.company, o.card.company)] {
                guard !a.isEmpty, !b.isEmpty else { continue }
                let ka = TextNormalizer.comparisonKey(a), kb = TextNormalizer.comparisonKey(b)
                if ka != kb, CompanyMatcher.similarity(ka, kb) < 0.5 {
                    result.report.issues.append(QualityIssue(field: field, message: "再解析で\(field.label)が一致しません（\(b)）", severity: .error))
                    result.report.verdict = .needsReview
                }
            }
        }
        return result
    }
}

/// 登録後の利用者の修正から算出する精度指標。
/// 「OCR 抽出値」と「確定値」を比較し、修正されなかった割合を正答率とみなす。
public struct AccuracyStats: Sendable, Equatable {
    public struct FieldStat: Sendable, Equatable {
        public var correct = 0
        public var total = 0
        public var rate: Double? { total == 0 ? nil : Double(correct) / Double(total) }
    }
    public var name = FieldStat()
    public var company = FieldStat()
    public var phone = FieldStat()
    public var email = FieldStat()
    public var classification = FieldStat()
    public var scanned = 0
    public var autoRegistered = 0
    public var needsReview = 0
    public var failed = 0

    public init() {}

    public var autoRegisterRate: Double? { scanned == 0 ? nil : Double(autoRegistered) / Double(scanned) }
    public var reviewRate: Double? { scanned == 0 ? nil : Double(needsReview + failed) / Double(scanned) }

    /// - Parameters:
    ///   - ocr: OCR が抽出した値
    ///   - confirmed: 利用者が確認済みの最終値
    public mutating func add(ocr: ParsedCard, confirmed: ParsedCard) {
        func key(_ s: String) -> String { TextNormalizer.comparisonKey(s) }
        func cmp(_ stat: inout FieldStat, _ a: String, _ b: String) {
            guard !b.isEmpty || !a.isEmpty else { return }
            stat.total += 1
            if key(a) == key(b) { stat.correct += 1 }
        }
        func cmpSet(_ stat: inout FieldStat, _ a: [String], _ b: [String], digits: Bool) {
            guard !a.isEmpty || !b.isEmpty else { return }
            stat.total += 1
            let na = Set(a.map { digits ? CardParser.domesticDigits($0) : $0.lowercased() })
            let nb = Set(b.map { digits ? CardParser.domesticDigits($0) : $0.lowercased() })
            if na == nb { stat.correct += 1 }
        }
        cmp(&name, ocr.name, confirmed.name)
        cmp(&company, ocr.company, confirmed.company)
        cmpSet(&phone, ocr.phones + ocr.mobiles, confirmed.phones + confirmed.mobiles, digits: true)
        cmpSet(&email, ocr.emails, confirmed.emails, digits: false)
        for (a, b) in [(ocr.department, confirmed.department), (ocr.title, confirmed.title),
                       (ocr.address, confirmed.address), (ocr.postalCode, confirmed.postalCode),
                       (ocr.nameKana, confirmed.nameKana)] {
            cmp(&classification, a, b)
        }
        cmp(&classification, ocr.name, confirmed.name)
        cmp(&classification, ocr.company, confirmed.company)
    }
}
