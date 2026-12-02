import Foundation

/// 端末内の日本語辞書（CFStringTokenizer）で漢字の読みを推定する。
/// 氏名の読みは推定が外れやすいため、結果は「推定読み」として並び替えにだけ使い、
/// ふりがな欄には利用者が確定するまで入れない。
enum ReadingEstimator {
    static func hiragana(for text: String) -> String? {
        let parts = text.split(whereSeparator: { $0 == " " || $0 == "\u{3000}" }).map(String.init)
        let readings = parts.compactMap(reading(of:))
        guard readings.count == parts.count, !readings.isEmpty else { return nil }
        return readings.joined(separator: " ")
    }

    private static func reading(of text: String) -> String? {
        let cf = text as CFString
        let range = CFRangeMake(0, CFStringGetLength(cf))
        let locale = CFLocaleCreate(kCFAllocatorDefault, "ja_JP" as CFString)
        guard let tokenizer = CFStringTokenizerCreate(kCFAllocatorDefault, cf, range, kCFStringTokenizerUnitWordBoundary, locale) else { return nil }
        var result = ""
        var tokenType = CFStringTokenizerAdvanceToNextToken(tokenizer)
        while tokenType != [] {
            let tokenRange = CFStringTokenizerGetCurrentTokenRange(tokenizer)
            let token = (text as NSString).substring(with: NSRange(location: tokenRange.location, length: tokenRange.length))
            if token.unicodeScalars.allSatisfy({ (0x3040...0x30FF).contains($0.value) }) {
                result += token
            } else if let latin = CFStringTokenizerCopyCurrentTokenAttribute(tokenizer, kCFStringTokenizerAttributeLatinTranscription) as? String {
                let m = NSMutableString(string: latin)
                CFStringTransform(m as CFMutableString, nil, kCFStringTransformLatinHiragana, false)
                result += m as String
            } else {
                return nil
            }
            tokenType = CFStringTokenizerAdvanceToNextToken(tokenizer)
        }
        // ローマ字が残った場合は失敗扱い
        if result.contains(where: { $0.isASCII && $0.isLetter }) { return nil }
        return result.isEmpty ? nil : result
    }
}
