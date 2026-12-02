import Foundation

/// 会社名の表記揺れ判定。自動統合はせず、候補の提示だけを行う。
public enum CompanyMatcher {
    /// 確実に同一とみなせる表記の統一キー。
    /// 全角/半角・空白・(株)/㈱→株式会社 の略記を統一するが、前株/後株の位置は保持する。
    public static func exactKey(_ name: String) -> String {
        var t = TextNormalizer.normalizeLine(name)
        let abbreviations = [
            "(株)": "株式会社", "(有)": "有限会社", "(同)": "合同会社", "(資)": "合資会社", "(名)": "合名会社",
            "(一社)": "一般社団法人", "(一財)": "一般財団法人", "(公社)": "公益社団法人", "(公財)": "公益財団法人",
            "(社福)": "社会福祉法人", "(医)": "医療法人", "(学)": "学校法人", "(特非)": "特定非営利活動法人",
        ]
        for (abbr, full) in abbreviations { t = t.replacingOccurrences(of: abbr, with: full) }
        return TextNormalizer.comparisonKey(t)
    }

    /// 法人格を除いた比較キー。前株/後株・英語表記の法人格の違いを吸収する。
    public static func looseKey(_ name: String) -> String {
        var t = exactKey(name)
        let fullForms = Lexicon.strongCompanyMarkers.filter { !$0.hasPrefix("(") }.map(TextNormalizer.comparisonKey)
        for f in fullForms.sorted(by: { $0.count > $1.count }) { t = t.replacingOccurrences(of: f, with: "") }
        for e in ["co.,ltd.", "co.,ltd", "co.ltd.", "co.ltd", "corporation", "corp.", "inc.", "inc", "k.k.", "llc", "ltd.", "limited", "gmbh"] {
            t = t.replacingOccurrences(of: e, with: "")
        }
        t = t.filter { !",.・-_()".contains($0) }
        return t
    }

    /// レーベンシュタイン距離による類似度（0〜1）。
    public static func similarity(_ a: String, _ b: String) -> Double {
        let x = Array(a), y = Array(b)
        if x.isEmpty && y.isEmpty { return 1 }
        if x.isEmpty || y.isEmpty { return 0 }
        var prev = Array(0...y.count)
        var cur = Array(repeating: 0, count: y.count + 1)
        for i in 1...x.count {
            cur[0] = i
            for j in 1...y.count {
                cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] == y[j - 1] ? 0 : 1))
            }
            swap(&prev, &cur)
        }
        return 1 - Double(prev[y.count]) / Double(max(x.count, y.count))
    }

    public struct Candidate: Hashable, Sendable {
        public let ids: [UUID]
        public let reason: String
    }

    /// 同一企業の可能性があるグループを返す（exactKey が異なるものだけ）。
    public static func findVariantGroups(_ companies: [(id: UUID, name: String)], threshold: Double = 0.8) -> [Candidate] {
        let items = companies.map { (id: $0.id, name: $0.name, exact: exactKey($0.name), loose: looseKey($0.name)) }
        var parent = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0.id) })
        var reasons: [UUID: String] = [:]
        func find(_ x: UUID) -> UUID { var r = x; while parent[r]! != r { r = parent[r]! }; return r }
        func union(_ a: UUID, _ b: UUID, _ reason: String) {
            let ra = find(a), rb = find(b)
            if ra != rb { parent[rb] = ra; reasons[ra] = reasons[ra] ?? reason; if let r = reasons[rb] { reasons[ra] = reasons[ra] ?? r } }
        }
        for i in items.indices {
            for j in items.indices where j > i {
                let a = items[i], b = items[j]
                guard a.exact != b.exact, !a.loose.isEmpty, !b.loose.isEmpty else { continue }
                if a.loose == b.loose {
                    union(a.id, b.id, "法人格の表記違い")
                } else if min(a.loose.count, b.loose.count) >= 3, similarity(a.loose, b.loose) >= threshold {
                    union(a.id, b.id, "名称が類似（OCR誤読の可能性）")
                }
            }
        }
        var groups: [UUID: [UUID]] = [:]
        for it in items { groups[find(it.id), default: []].append(it.id) }
        return groups.filter { $0.value.count > 1 }
            .map { Candidate(ids: $0.value, reason: reasons[$0.key] ?? "表記揺れの可能性") }
            .sorted { $0.ids.count > $1.ids.count }
    }
}
