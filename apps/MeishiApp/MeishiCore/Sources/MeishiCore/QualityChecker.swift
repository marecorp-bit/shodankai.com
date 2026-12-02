import Foundation

public enum IssueSeverity: String, Codable, Sendable {
    /// 自動登録を止める問題
    case error
    /// 登録はするが、利用者に注意を表示する問題
    case warning
}

public struct QualityIssue: Codable, Hashable, Sendable {
    public var field: CardField?
    public var message: String
    public var severity: IssueSeverity

    public init(field: CardField?, message: String, severity: IssueSeverity) {
        self.field = field; self.message = message; self.severity = severity
    }
}

public enum QualityVerdict: String, Codable, Sendable {
    /// 自動登録してよい
    case autoRegister
    /// 要確認（利用者の確認が必要）
    case needsReview
    /// 読み取り失敗（画像は保存し、要確認リストに入れる）
    case failed
}

/// 品質チェックの結果。OCR エンジンの信頼度（ocrConfidence）と独自検証（issues / score）は分けて持つ。
public struct QualityReport: Codable, Hashable, Sendable {
    public var verdict: QualityVerdict
    public var issues: [QualityIssue]
    /// OCR エンジンが返した信頼度の平均（0〜1）。
    public var ocrConfidence: Float
    /// 独自検証によるスコア。再解析結果の比較に使う。
    public var score: Double

    public var errors: [QualityIssue] { issues.filter { $0.severity == .error } }
    public var warnings: [QualityIssue] { issues.filter { $0.severity == .warning } }
}

public struct QualityPolicy: Codable, Hashable, Sendable {
    /// 氏名・会社名の OCR 信頼度がこれ未満なら要確認にする。
    public var minKeyFieldConfidence: Float
    /// 会社名が無い名刺（個人名刺）も自動登録するか。
    public var allowMissingCompany: Bool

    public init(minKeyFieldConfidence: Float = 0.3, allowMissingCompany: Bool = false) {
        self.minKeyFieldConfidence = minKeyFieldConfidence
        self.allowMissingCompany = allowMissingCompany
    }
}

public struct QualityChecker: Sendable {
    public var policy: QualityPolicy
    public init(policy: QualityPolicy = QualityPolicy()) { self.policy = policy }

    public static let emailRegex = try! NSRegularExpression(
        pattern: #"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$"#)

    public static func isValidEmail(_ s: String) -> Bool {
        emailRegex.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    /// 国内電話番号として妥当か（0 始まり 10〜11 桁）。
    public static func isValidPhone(_ s: String) -> Bool {
        let d = CardParser.domesticDigits(s)
        guard d.hasPrefix("0") else { return false }
        if d.hasPrefix("0120") || d.hasPrefix("0570") { return d.count == 10 }
        if d.hasPrefix("0800") { return d.count == 11 }
        if ["070", "080", "090", "050", "020"].contains(String(d.prefix(3))) { return d.count == 11 }
        return d.count == 10
    }

    public static func isValidPostal(_ s: String) -> Bool {
        s.range(of: #"^\d{3}-\d{4}$"#, options: .regularExpression) != nil
    }

    public func assess(_ card: ParsedCard, lines: [OCRLine]) -> QualityReport {
        var issues: [QualityIssue] = []
        let totalChars = lines.reduce(0) { $0 + $1.text.filter { !$0.isWhitespace }.count }
        let ocrConf: Float = lines.isEmpty ? 0 : lines.map(\.confidence).reduce(0, +) / Float(lines.count)

        if lines.isEmpty || totalChars < 6 {
            issues.append(.init(field: nil, message: "文字をほとんど検出できませんでした", severity: .error))
            return QualityReport(verdict: .failed, issues: issues, ocrConfidence: ocrConf, score: -100)
        }

        // 氏名
        if card.name.isEmpty {
            issues.append(.init(field: .name, message: "氏名を特定できませんでした", severity: .error))
        } else {
            let core = card.name.filter { !$0.isWhitespace }
            if core.contains(where: { $0.isASCIIDigit }) || core.contains("@") {
                issues.append(.init(field: .name, message: "氏名に数字や記号が含まれています（分類誤りの可能性）", severity: .error))
            }
            if CardParser.hasCompanyMarker(card.name).strong {
                issues.append(.init(field: .name, message: "氏名に法人格が含まれています（分類誤りの可能性）", severity: .error))
            }
            if core.count < 2 || core.count > 12 {
                issues.append(.init(field: .name, message: "氏名の文字数が不自然です", severity: .error))
            }
            if let c = card.confidences[.name], c < policy.minKeyFieldConfidence {
                issues.append(.init(field: .name, message: "氏名の認識信頼度が低いです", severity: .error))
            }
            if !card.name.contains(where: { $0.isKanji }) && !card.name.contains(where: { $0.isASCIILetter }) {
                issues.append(.init(field: .name, message: "氏名がかなのみです（読み仮名の誤認の可能性）", severity: .warning))
            }
        }

        // 会社名
        if card.company.isEmpty {
            issues.append(.init(field: .company, message: "会社名を特定できませんでした",
                                severity: policy.allowMissingCompany ? .warning : .error))
        } else {
            if card.company.contains("@") || Lexicon.prefectures.contains(where: { card.company.hasPrefix($0) }) {
                issues.append(.init(field: .company, message: "会社名に住所やメールが混入しています", severity: .error))
            }
            if let c = card.confidences[.company], c < policy.minKeyFieldConfidence {
                issues.append(.init(field: .company, message: "会社名の認識信頼度が低いです", severity: .error))
            }
            if !CardParser.hasCompanyMarker(card.company).strong {
                issues.append(.init(field: .company, message: "法人格が見つからないため会社名の判定が不確実です", severity: .warning))
            }
        }
        if !card.name.isEmpty, TextNormalizer.comparisonKey(card.name) == TextNormalizer.comparisonKey(card.company) {
            issues.append(.init(field: .name, message: "氏名と会社名が同一です", severity: .error))
        }

        // 連絡先（欠落は問題にしない。形式不正は警告）
        for p in card.phones where !Self.isValidPhone(p) {
            issues.append(.init(field: .phone, message: "電話番号の桁数が不正です: \(p)", severity: .warning))
        }
        for p in card.mobiles where !Self.isValidPhone(p) {
            issues.append(.init(field: .mobile, message: "携帯番号の桁数が不正です: \(p)", severity: .warning))
        }
        for p in card.faxes where !Self.isValidPhone(p) {
            issues.append(.init(field: .fax, message: "FAX番号の桁数が不正です: \(p)", severity: .warning))
        }
        for e in card.emails where !Self.isValidEmail(e) {
            issues.append(.init(field: .email, message: "メールアドレスの形式が不正です: \(e)", severity: .warning))
        }
        if !card.postalCode.isEmpty, !Self.isValidPostal(card.postalCode) {
            issues.append(.init(field: .postalCode, message: "郵便番号の形式が不正です", severity: .warning))
        }
        if !card.address.isEmpty {
            let hasPref = Lexicon.prefectures.contains { card.address.contains($0) }
            let hasCity = card.address.range(of: "[市区町村郡]", options: .regularExpression) != nil
            if !hasPref && !hasCity {
                issues.append(.init(field: .address, message: "住所に都道府県・市区町村が見つかりません", severity: .warning))
            }
            if card.address.contains("@") {
                issues.append(.init(field: .address, message: "住所にメールアドレスが混入しています", severity: .warning))
            }
        }
        // 項目間の重複（同じ文字列が複数項目に入っている）
        let keyed = [card.name, card.company, card.department, card.title].filter { !$0.isEmpty }
        if Set(keyed).count != keyed.count {
            issues.append(.init(field: nil, message: "同じ文字列が複数の項目に分類されています", severity: .error))
        }
        // 低信頼度の連絡先は警告
        for f in [CardField.phone, .mobile, .email] {
            if let c = card.confidences[f], c < policy.minKeyFieldConfidence {
                issues.append(.init(field: f, message: "\(f.label)の認識信頼度が低いです", severity: .warning))
            }
        }

        let verdict: QualityVerdict = issues.contains { $0.severity == .error } ? .needsReview : .autoRegister
        return QualityReport(verdict: verdict, issues: issues, ocrConfidence: ocrConf,
                             score: Self.score(card, issues: issues, ocrConfidence: ocrConf))
    }

    /// 再解析結果の比較用スコア。
    public static func score(_ card: ParsedCard, issues: [QualityIssue], ocrConfidence: Float) -> Double {
        var s = 0.0
        if !card.name.isEmpty { s += 3 }
        if !card.company.isEmpty { s += 3 }
        if !card.department.isEmpty { s += 0.5 }
        if !card.title.isEmpty { s += 0.5 }
        if !card.address.isEmpty { s += 1 }
        if isValidPostal(card.postalCode) { s += 0.5 }
        s += Double(card.phones.filter(isValidPhone).count + card.mobiles.filter(isValidPhone).count) * 0.7
        s += Double(card.emails.filter(isValidEmail).count) * 0.8
        s -= Double(issues.filter { $0.severity == .error }.count) * 2.5
        s -= Double(issues.filter { $0.severity == .warning }.count) * 0.5
        s += Double(ocrConfidence)
        return s
    }
}
