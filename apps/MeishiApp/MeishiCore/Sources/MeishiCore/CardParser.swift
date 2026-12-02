import Foundation

/// OCR の行データ（文字列＋座標＋信頼度）から名刺の項目を抽出する。
///
/// 方針:
/// - 形式で確実に判定できる項目（メール・URL・電話・郵便番号・住所）を先に取り出す。
/// - 残った行を、語彙（法人格・部署・役職）と文字の大きさ・位置関係で分類する。
/// - 判別できないものは空欄のままにし、「その他」に原文を残す。推測で補完しない。
public struct CardParser: Sendable {
    public init() {}

    struct WorkLine {
        var text: String
        let conf: Float
        let box: OCRRect
        var consumed = false
    }

    public func parse(_ lines: [OCRLine]) -> ParsedCard {
        var card = ParsedCard()
        var work = prepare(lines)
        guard !work.isEmpty else { return card }
        extractContacts(&work, &card)
        classifyRemaining(&work, &card)
        return card
    }

    // MARK: - 前処理

    func prepare(_ lines: [OCRLine]) -> [WorkLine] {
        lines
            .map { WorkLine(text: TextNormalizer.normalizeLine($0.text), conf: $0.confidence, box: $0.box) }
            .filter { !$0.text.isEmpty }
            .sorted { a, b in
                // 同じ行（縦方向にほぼ重なる）なら左から、そうでなければ上から
                if abs(a.box.midY - b.box.midY) < min(a.box.height, b.box.height) * 0.5 {
                    return a.box.x < b.box.x
                }
                return a.box.midY < b.box.midY
            }
    }

    // MARK: - 連絡先（形式で判定できる項目）

    static let emailRegex = try! NSRegularExpression(
        pattern: #"[A-Za-z0-9._%+\-]+\s?@\s?[A-Za-z0-9\-]+(?:\s?\.\s?[A-Za-z0-9\-]+)+"#)
    static let urlRegex = try! NSRegularExpression(
        pattern: #"(?:https?://)?(?:www\.)?[A-Za-z0-9][A-Za-z0-9\-]*(?:\.[A-Za-z0-9\-]+)*\.(?:co\.jp|or\.jp|ne\.jp|ac\.jp|go\.jp|lg\.jp|ed\.jp|gr\.jp|com|jp|net|org|biz|info|io|co|tokyo|shop|site|me|us|uk|asia|online|tech|design|ai|app|dev|store|work|link|xyz)(?![A-Za-z0-9\-])(?:/[^\s]*)?"#,
        options: [.caseInsensitive])
    static let phoneRegex = try! NSRegularExpression(
        pattern: #"(?<![\d])(?:\+\s?81[\s\-\.]?\(?0?\)?[\s\-\.]?\d{1,4}|\(?0\d{1,4}\)?)[\s\-\.]?\d{1,4}[\s\-\.]?\d{3,4}(?![\d])"#)
    static let postalRegex = try! NSRegularExpression(
        pattern: #"(?:〒|〶|干|T)\s?(\d{3})\s?-\s?(\d{4})(?![\d\-])|〒\s?(\d{3})(\d{4})(?![\d\-])|^(\d{3})-(\d{4})(?![\d\-])"#)

    func extractContacts(_ work: inout [WorkLine], _ card: inout ParsedCard) {
        var expectAddressAfter: Int? = nil
        var lastAddressLine: Int? = nil

        for i in work.indices {
            var text = work[i].text
            let conf = work[i].conf

            // メール
            text = text.replacingOccurrences(of: "(at)", with: "@").replacingOccurrences(of: "[at]", with: "@")
            let emailMatches = Self.matches(Self.emailRegex, in: text)
            for m in emailMatches {
                appendUnique(&card.emails, String(text[m]).filter { !$0.isWhitespace })
                card.confidences[.email] = min(card.confidences[.email] ?? 1, conf)
            }
            for m in emailMatches.reversed() { text.replaceSubrange(m, with: " ") }
            // URL
            let urlMatches = Self.matches(Self.urlRegex, in: text)
            for m in urlMatches {
                appendUnique(&card.websites, String(text[m]))
                card.confidences[.website] = min(card.confidences[.website] ?? 1, conf)
            }
            for m in urlMatches.reversed() { text.replaceSubrange(m, with: " ") }
            // 郵便番号
            var hadPostal = false
            if let m = Self.postalRegex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) {
                let groups = (1...6).compactMap { idx -> String? in
                    let r = m.range(at: idx)
                    guard r.location != NSNotFound, let rr = Range(r, in: text) else { return nil }
                    return String(text[rr])
                }
                if groups.count == 2, card.postalCode.isEmpty {
                    card.postalCode = "\(groups[0])-\(groups[1])"
                    card.confidences[.postalCode] = conf
                    if let rr = Range(m.range, in: text) { text.replaceSubrange(rr, with: " ") }
                    hadPostal = true
                }
            }
            // 電話・FAX・携帯
            text = TextNormalizer.normalizeDashesBetweenDigits(text)
            let phoneMatches = Self.matches(Self.phoneRegex, in: text)
            if !phoneMatches.isEmpty {
                var prevEnd = text.startIndex
                var labeled: [(Range<String.Index>, PhoneKind)] = []
                for m in phoneMatches {
                    let prefix = String(text[prevEnd..<m.lowerBound])
                    let kinds = Self.phoneKinds(prefix: prefix, number: String(text[m]))
                    for k in kinds { labeled.append((m, k)) }
                    prevEnd = m.upperBound
                }
                for (m, kind) in labeled {
                    let raw = String(text[m]).trimmingCharacters(in: .whitespaces)
                    let digits = Self.domesticDigits(raw)
                    guard (9...12).contains(digits.count) else { continue }
                    switch kind {
                    case .phone: appendUnique(&card.phones, raw); card.confidences[.phone] = min(card.confidences[.phone] ?? 1, conf)
                    case .mobile: appendUnique(&card.mobiles, raw); card.confidences[.mobile] = min(card.confidences[.mobile] ?? 1, conf)
                    case .fax: appendUnique(&card.faxes, raw); card.confidences[.fax] = min(card.confidences[.fax] ?? 1, conf)
                    }
                }
                for m in phoneMatches.reversed() { text.replaceSubrange(m, with: " ") }
            }

            let remainder = Self.stripLabels(text)
            // 住所
            if Self.isAddressLike(remainder) || (expectAddressAfter == i - 1 && Self.looksLikeAddressContinuation(remainder)) || (hadPostal && Self.isAddressLikeLoose(remainder)) {
                let addr = Self.stripAddressLabel(remainder)
                if card.address.isEmpty {
                    card.address = addr
                    card.confidences[.address] = conf
                    lastAddressLine = i
                } else if lastAddressLine == i - 1 && Self.isBuildingLine(addr) {
                    card.address += " " + addr
                    lastAddressLine = i
                } else {
                    appendUnique(&card.others, (hadPostal ? "" : "") + addr)
                }
                work[i].consumed = true
                continue
            }
            // 住所の次行に建物名
            if let last = lastAddressLine, last == i - 1, Self.isBuildingLine(remainder), !Self.hasCompanyMarker(remainder).strong {
                card.address += " " + remainder
                lastAddressLine = i
                work[i].consumed = true
                continue
            }
            if hadPostal && remainder.isEmpty { expectAddressAfter = i }

            if remainder.isEmpty {
                work[i].consumed = true
            } else {
                work[i].text = remainder
            }
        }
    }

    enum PhoneKind { case phone, mobile, fax }

    static func phoneKinds(prefix: String, number: String) -> [PhoneKind] {
        // 直前のラベル語を取り出す
        let lowered = prefix.lowercased()
        let tokens = lowered
            .split(whereSeparator: { " :：.．/／|｜,、()[]【】<>".contains($0) })
            .map(String.init)
        let tail = tokens.suffix(2)
        var kinds: [PhoneKind] = []
        let hasFax = tail.contains { t in Lexicon.faxLabels.contains(t) || t.hasSuffix("fax") }
        let hasMobile = tail.contains { t in Lexicon.mobileLabels.contains(t) || t.hasSuffix("携帯") }
        let hasPhone = tail.contains { t in Lexicon.phoneLabels.contains(t) || t.hasSuffix("tel") || t.hasSuffix("電話") }
        if hasFax { kinds.append(.fax) }
        if hasMobile { kinds.append(.mobile) }
        if hasPhone && !hasMobile { kinds.append(.phone) }
        if kinds.isEmpty {
            let d = domesticDigits(number)
            if d.count == 11, ["070", "080", "090"].contains(String(d.prefix(3))) {
                kinds.append(.mobile)
            } else {
                kinds.append(.phone)
            }
        } else if kinds == [.phone] {
            // TEL 表記でも携帯番号帯なら携帯として扱う
            let d = domesticDigits(number)
            if d.count == 11, ["070", "080", "090"].contains(String(d.prefix(3))) { kinds = [.mobile] }
        }
        return kinds
    }

    /// "+81 3-1234-5678" → "0312345678"
    public static func domesticDigits(_ raw: String) -> String {
        var d = TextNormalizer.digits(raw)
        if raw.contains("+") && d.hasPrefix("81") {
            d.removeFirst(2)
            if !d.hasPrefix("0") { d = "0" + d }
        }
        return d
    }

    static func matches(_ re: NSRegularExpression, in text: String) -> [Range<String.Index>] {
        re.matches(in: text, range: NSRange(text.startIndex..., in: text))
            .compactMap { Range($0.range, in: text) }
    }

    /// 行に残ったラベル語や記号を取り除く。
    static func stripLabels(_ s: String) -> String {
        let separators: Set<Character> = [":", "：", "/", "／", "|", "｜", "・", ",", "、"]
        let tokens = s.split(separator: " ").map(String.init)
        let kept = tokens.filter { tok in
            let core = tok.trimmingCharacters(in: CharacterSet(charactersIn: ".:：/／|｜()（）[]【】・,、"))
            if core.isEmpty { return false }
            let l = core.lowercased()
            return !(Lexicon.fieldLabels.contains(l) || Lexicon.phoneLabels.contains(l)
                     || Lexicon.mobileLabels.contains(l) || Lexicon.faxLabels.contains(l)
                     || l == "tel/fax" || l == "e" || l == "url" || l == "(代)" || l == "代" || l == "直通")
        }
        var out = kept.joined(separator: " ")
        while let f = out.first, separators.contains(f) || f == " " { out.removeFirst() }
        while let l = out.last, separators.contains(l) || l == " " { out.removeLast() }
        return out
    }

    static func stripAddressLabel(_ s: String) -> String {
        var t = s
        for label in ["住所", "所在地", "本社所在地", "Address", "ADDRESS", "Add"] {
            if t.hasPrefix(label) {
                t.removeFirst(label.count)
                t = t.trimmingCharacters(in: CharacterSet(charactersIn: " :：."))
            }
        }
        return t
    }

    static let addressDetailRegex = try! NSRegularExpression(
        pattern: #"(市|区|郡|町|村).*(\d|[一二三四五六七八九十]+丁目|番地|番|号)"#)

    static func isAddressLike(_ s: String) -> Bool {
        guard s.count >= 5 else { return false }
        if s.contains("@") { return false }
        let marker = hasCompanyMarker(s)
        let startsWithPref = Lexicon.prefectures.contains { s.hasPrefix($0) || stripAddressLabel(s).hasPrefix($0) }
        if startsWithPref { return true }
        if marker.strong { return false }
        let hasPref = Lexicon.prefectures.contains { s.contains($0) }
        let detail = addressDetailRegex.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
        if hasPref && detail { return true }
        // 都道府県が省略されている住所（政令市など）
        if detail, s.range(of: #"\d+(-|丁目|番)"#, options: .regularExpression) != nil,
           s.range(of: #"^[^\d]{1,8}(市|区)"#, options: .regularExpression) != nil {
            return true
        }
        return false
    }

    /// 郵便番号と同じ行にある住所は判定を緩める。
    static func isAddressLikeLoose(_ s: String) -> Bool {
        guard s.count >= 4, !hasCompanyMarker(s).strong else { return false }
        return s.contains(where: { $0.isKanji }) && (s.contains(where: { $0.isASCIIDigit }) || s.hasSuffix("市") || s.hasSuffix("区") || s.hasSuffix("町"))
    }

    static func looksLikeAddressContinuation(_ s: String) -> Bool {
        isAddressLikeLoose(s)
    }

    static func isBuildingLine(_ s: String) -> Bool {
        guard !s.isEmpty, s.count <= 40 else { return false }
        if s.range(of: #"^\d{1,3}\s?(F|階)$"#, options: .regularExpression) != nil { return true }
        return Lexicon.buildingWords.contains { s.contains($0) }
            && !Lexicon.titles.contains { s.hasSuffix($0) }
    }

    // MARK: - 会社・氏名・部署・役職

    static func hasCompanyMarker(_ s: String) -> (strong: Bool, weak: Bool) {
        let strong = Lexicon.strongCompanyMarkers.contains { s.contains($0) }
        let l = s.lowercased()
        let english = s.contains(where: { $0.isASCIILetter })
            && Lexicon.englishCompanyMarkers.contains { m in
                guard let r = l.range(of: m) else { return false }
                // 単語境界を確認
                let before = r.lowerBound == l.startIndex ? " " : l[l.index(before: r.lowerBound)]
                let after = r.upperBound == l.endIndex ? " " : l[r.upperBound]
                return !before.isLetter && !after.isLetter
            }
        let weak = Lexicon.weakCompanyMarkers.contains { s.contains($0) }
        return (strong || english, weak)
    }

    static func isTitleToken(_ t: String) -> Bool {
        let core = t.trimmingCharacters(in: CharacterSet(charactersIn: "()（）・/／"))
        guard !core.isEmpty, core.count <= 20 else { return false }
        if core.contains(where: { $0.isASCIIDigit }) { return false }
        let upper = core.uppercased()
        for title in Lexicon.titles {
            if core == title || upper == title { return true }
            if core.hasSuffix(title), core.count <= title.count + 8, title.count >= 2 { return true }
        }
        return false
    }

    static func isDepartmentToken(_ t: String) -> Bool {
        let core = t.trimmingCharacters(in: CharacterSet(charactersIn: "()（）・/／"))
        guard core.count >= 2, core.count <= 25 else { return false }
        if hasCompanyMarker(core).strong { return false }
        for suffix in Lexicon.departmentSuffixes where core.hasSuffix(suffix) && core.count > suffix.count {
            if suffix.count == 1 {
                if Lexicon.departmentWords.contains(where: { core.contains($0) }) || core.count >= 4 || core.contains("第") {
                    return true
                }
            } else {
                return true
            }
        }
        return Lexicon.departmentWords.contains(where: { core == $0 })
    }

    /// 日本語の氏名らしさ。
    static func isJapaneseNameLike(_ s: String) -> Bool {
        let core = s.filter { !$0.isWhitespace && $0 != "・" }
        guard (2...10).contains(core.count) else { return false }
        guard core.allSatisfy({ $0.isJapanese || $0 == "ー" }) else { return false }
        if hasCompanyMarker(s).strong || hasCompanyMarker(s).weak { return false }
        if isTitleToken(core) || isDepartmentToken(core) { return false }
        if Lexicon.prefectures.contains(where: { core.hasPrefix($0) }) { return false }
        if Lexicon.buildingWords.contains(where: { core.contains($0) }) { return false }
        // 漢字を含まない日本語行は、ふりがなの可能性が高い（別扱い）
        return true
    }

    static func isLatinNameLike(_ s: String) -> Bool {
        let words = s.split(separator: " ")
        guard (2...4).contains(words.count), s.count <= 40 else { return false }
        guard words.allSatisfy({ w in
            w.allSatisfy { $0.isASCIILetter || $0 == "." || $0 == "-" || $0 == "'" } && (w.first?.isUppercase ?? false)
        }) else { return false }
        let l = s.lowercased()
        if Lexicon.englishTitleWords.contains(where: { l.split(separator: " ").map(String.init).contains($0) }) { return false }
        if hasCompanyMarker(s).strong { return false }
        return true
    }

    func classifyRemaining(_ work: inout [WorkLine], _ card: inout ParsedCard) {
        let heights = work.map { $0.box.height }.sorted()
        let median = max(heights[heights.count / 2], 0.0001)

        var departments: [String] = []
        var titles: [String] = []
        var others: [(Int, String)] = []

        // 1. 会社名
        let open = work.indices.filter { !work[$0].consumed }
        let strongIdx = open.filter { Self.hasCompanyMarker(work[$0].text).strong }
        let japaneseStrong = strongIdx.filter { work[$0].text.contains(where: { $0.isJapanese }) }
        var companyIndex: Int? = (japaneseStrong.isEmpty ? strongIdx : japaneseStrong)
            .max { work[$0].box.height < work[$1].box.height }
        if companyIndex == nil {
            let weakIdx = open.filter { i in
                let t = work[i].text
                return Self.hasCompanyMarker(t).weak && !Self.isDepartmentToken(t) && !Self.isTitleToken(t)
            }
            companyIndex = weakIdx.max { work[$0].box.height < work[$1].box.height }
        }
        if let ci = companyIndex {
            var tokens = work[ci].text.split(separator: " ").map(String.init)
            // 末尾の部署・役職を切り離す（例: 「株式会社ABC 営業部」）
            while tokens.count > 1, let last = tokens.last, !Self.hasCompanyMarker(last).strong,
                  Self.isTitleToken(last) || Self.isDepartmentToken(last) {
                if Self.isTitleToken(last) { titles.insert(last, at: 0) } else { departments.insert(last, at: 0) }
                tokens.removeLast()
            }
            card.company = tokens.joined(separator: " ")
            card.confidences[.company] = work[ci].conf
            work[ci].consumed = true
            // 他の法人名行（グループ会社名・英語表記など）は「その他」へ
            for i in strongIdx where i != ci { others.append((i, work[i].text)); work[i].consumed = true }
        }

        // 2. 氏名（部署・役職を切り離した残りが氏名らしい行のうち、文字が最も大きいもの）
        struct NameCandidate { let index: Int; let name: String; let kanaInParen: String?; let depts: [String]; let titles: [String]; let score: Double; let latin: Bool }
        var candidates: [NameCandidate] = []
        for i in work.indices where !work[i].consumed {
            var text = work[i].text
            var kanaInParen: String? = nil
            if let r = text.range(of: #"\(([ぁ-んァ-ヶー\s]+)\)"#, options: .regularExpression) {
                kanaInParen = String(text[r]).trimmingCharacters(in: CharacterSet(charactersIn: "() "))
                text.removeSubrange(r)
            }
            var tokens = text.split(separator: " ").map(String.init)
            var d: [String] = [], t: [String] = []
            while let f = tokens.first, tokens.count > 1, Self.isTitleToken(f) || Self.isDepartmentToken(f) {
                if Self.isTitleToken(f) { t.append(f) } else { d.append(f) }
                tokens.removeFirst()
            }
            while let l = tokens.last, tokens.count > 1, Self.isTitleToken(l) || Self.isDepartmentToken(l) {
                if Self.isTitleToken(l) { t.insert(l, at: 0) } else { d.insert(l, at: 0) }
                tokens.removeLast()
            }
            let rest = tokens.joined(separator: " ")
            let hRatio = work[i].box.height / median
            if Self.isJapaneseNameLike(rest) {
                let hasKanji = rest.contains(where: { $0.isKanji })
                var score = hRatio * 2
                if tokens.count == 2 { score += 0.6 }
                let len = rest.filter { !$0.isWhitespace }.count
                if (3...5).contains(len) { score += 0.4 }
                if !hasKanji { score -= 1.5 } // カナのみは読み仮名の可能性
                score += Double(work[i].conf) * 0.3
                candidates.append(NameCandidate(index: i, name: rest, kanaInParen: kanaInParen, depts: d, titles: t, score: score, latin: false))
            } else if Self.isLatinNameLike(rest) {
                candidates.append(NameCandidate(index: i, name: rest, kanaInParen: nil, depts: d, titles: t, score: hRatio * 2 - 2.0, latin: true))
            }
        }
        var nameIndex: Int? = nil
        if let best = candidates.max(by: { $0.score < $1.score }) {
            card.name = best.name
            card.confidences[.name] = work[best.index].conf
            if let k = best.kanaInParen { card.nameKana = k; card.confidences[.nameKana] = work[best.index].conf }
            departments.append(contentsOf: best.depts)
            titles.append(contentsOf: best.titles)
            work[best.index].consumed = true
            nameIndex = best.index
        }

        // 3. ふりがな（カナのみの行）とローマ字表記
        for i in work.indices where !work[i].consumed {
            let text = work[i].text
            if Kana.isKanaOnly(text), text.filter({ !$0.isWhitespace }).count <= 20 {
                let distName = nameIndex.map { abs(work[$0].box.midY - work[i].box.midY) / max(work[$0].box.height, 0.0001) } ?? .infinity
                let distCompany = companyIndex.map { abs(work[$0].box.midY - work[i].box.midY) / max(work[$0].box.height, 0.0001) } ?? .infinity
                if distName <= 2.5, distName <= distCompany, card.nameKana.isEmpty, Kana.isKanaOnly(card.name) == false {
                    card.nameKana = text
                    card.confidences[.nameKana] = work[i].conf
                    work[i].consumed = true
                } else if distCompany <= 2.5, card.companyKana.isEmpty {
                    card.companyKana = text
                    card.confidences[.companyKana] = work[i].conf
                    work[i].consumed = true
                }
            }
        }

        // 4. 残りの行：部署・役職だけで構成されていれば割り当て、それ以外は「その他」
        for i in work.indices where !work[i].consumed {
            let tokens = work[i].text.split(separator: " ").map(String.init)
            if !tokens.isEmpty, tokens.allSatisfy({ Self.isTitleToken($0) || Self.isDepartmentToken($0) }) {
                for t in tokens {
                    if Self.isTitleToken(t) { titles.append(t) } else { departments.append(t) }
                }
                work[i].consumed = true
            } else if card.title.isEmpty, titles.isEmpty, Self.isEnglishTitleLine(work[i].text) {
                titles.append(work[i].text)
                work[i].consumed = true
            } else {
                others.append((i, work[i].text))
                work[i].consumed = true
            }
        }

        card.department = departments.joined(separator: " ")
        card.title = titles.joined(separator: " ")
        for (_, o) in others.sorted(by: { $0.0 < $1.0 }) { appendUnique(&card.others, o) }
    }

    static func isEnglishTitleLine(_ s: String) -> Bool {
        guard s.allSatisfy({ $0.isASCII }), s.count <= 50 else { return false }
        let words = s.lowercased().split(whereSeparator: { !$0.isLetter }).map(String.init)
        return words.contains { Lexicon.englishTitleWords.contains($0) }
    }
}
