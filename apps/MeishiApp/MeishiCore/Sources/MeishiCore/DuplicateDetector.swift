import Foundation

/// 重複判定に使う人物の要約。
public struct ContactFingerprint: Sendable, Hashable {
    public var id: UUID
    public var name: String
    public var company: String
    public var phones: [String]
    public var mobiles: [String]
    public var emails: [String]

    public init(id: UUID, name: String, company: String, phones: [String], mobiles: [String], emails: [String]) {
        self.id = id; self.name = name; self.company = company
        self.phones = phones; self.mobiles = mobiles; self.emails = emails
    }
}

public struct DuplicateMatch: Sendable, Hashable {
    public var id: UUID
    public var score: Int
    public var reasons: [String]
    /// 氏名は一致するが会社名が異なる（転職・異動の可能性）。
    public var possibleJobChange: Bool
}

public enum DuplicateDetector {
    /// 候補として提示する最低スコア。
    public static let threshold = 3

    public static func findMatches(for candidate: ContactFingerprint, in existing: [ContactFingerprint]) -> [DuplicateMatch] {
        let cName = TextNormalizer.comparisonKey(candidate.name)
        let cCompany = CompanyMatcher.looseKey(candidate.company)
        let cEmails = Set(candidate.emails.map { $0.lowercased() })
        let cMobiles = Set(candidate.mobiles.map(CardParser.domesticDigits).filter { $0.count >= 10 })
        let cPhones = Set(candidate.phones.map(CardParser.domesticDigits).filter { $0.count >= 10 })

        var results: [DuplicateMatch] = []
        for e in existing where e.id != candidate.id {
            var score = 0
            var reasons: [String] = []
            let nameMatch = !cName.isEmpty && TextNormalizer.comparisonKey(e.name) == cName
            let eCompany = CompanyMatcher.looseKey(e.company)
            let companyMatch = !cCompany.isEmpty && eCompany == cCompany
            if nameMatch { score += 2; reasons.append("氏名が一致") }
            if companyMatch && nameMatch { score += 2; reasons.append("会社名が一致") }
            if !cEmails.isDisjoint(with: e.emails.map { $0.lowercased() }) { score += 4; reasons.append("メールアドレスが一致") }
            if !cMobiles.isDisjoint(with: e.mobiles.map(CardParser.domesticDigits)) { score += 4; reasons.append("携帯番号が一致") }
            // 代表番号は同僚と共通のことが多いので弱い根拠
            if !cPhones.isDisjoint(with: e.phones.map(CardParser.domesticDigits)) { score += 1; reasons.append("電話番号が一致") }
            let jobChange = nameMatch && !companyMatch && !cCompany.isEmpty && !eCompany.isEmpty
            if jobChange { score += 1; reasons.append("会社名が異なる（転職・異動の可能性）") }
            if score >= threshold {
                results.append(DuplicateMatch(id: e.id, score: score, reasons: reasons, possibleJobChange: jobChange))
            }
        }
        return results.sorted { $0.score > $1.score }
    }
}
