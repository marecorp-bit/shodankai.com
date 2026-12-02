import Foundation

/// OCR 文字列の正規化。全角英数字→半角、ハイフン類の統一など。
/// カタカナは全角のまま残す（String.applyingTransform(.fullwidthToHalfwidth) は
/// カタカナまで半角化するため使わない）。
public enum TextNormalizer {
    /// 全角英数字・記号（U+FF01〜U+FF5E）を半角に、全角スペースを半角スペースにする。
    public static func halfWidthAlnum(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.unicodeScalars {
            switch u.value {
            case 0xFF01...0xFF5E:
                out.append(Unicode.Scalar(u.value - 0xFEE0)!)
            case 0x3000:
                out.append(" ")
            default:
                out.append(u)
            }
        }
        return String(out)
    }

    /// 連続する空白を 1 つにし、前後の空白を除く。
    public static func collapseSpaces(_ s: String) -> String {
        s.split(whereSeparator: { $0 == " " || $0 == "\t" || $0 == "\u{3000}" })
            .joined(separator: " ")
    }

    /// 1 行を正規化する。
    public static func normalizeLine(_ s: String) -> String {
        var t = halfWidthAlnum(s)
        // 丸囲み・括弧付きの法人略称を統一
        t = t.replacingOccurrences(of: "㈱", with: "(株)")
            .replacingOccurrences(of: "㈲", with: "(有)")
            .replacingOccurrences(of: "（", with: "(")
            .replacingOccurrences(of: "）", with: ")")
        return collapseSpaces(t)
    }

    /// ハイフン・長音・ダッシュ類。数字の区切りとして使われる文字。
    public static let dashCharacters: Set<Character> = ["-", "‐", "‑", "‒", "–", "—", "―", "−", "ー", "ｰ", "─", "━"]

    /// 数字列の中のハイフン類を "-" に統一する（数字に隣接するものだけ）。
    public static func normalizeDashesBetweenDigits(_ s: String) -> String {
        let chars = Array(s)
        var out: [Character] = []
        out.reserveCapacity(chars.count)
        for (i, c) in chars.enumerated() {
            if dashCharacters.contains(c) {
                let prevDigit = i > 0 && (chars[i - 1].isASCIIDigit || chars[i - 1] == " ")
                let nextDigit = i + 1 < chars.count && (chars[i + 1].isASCIIDigit || chars[i + 1] == " ")
                if prevDigit && nextDigit { out.append("-"); continue }
            }
            out.append(c)
        }
        return String(out)
    }

    /// 数字だけを取り出す。
    public static func digits(_ s: String) -> String {
        String(s.filter { $0.isASCIIDigit })
    }

    /// 文字比較用のキー（空白除去・半角化・小文字化・カタカナ→ひらがな）。
    public static func comparisonKey(_ s: String) -> String {
        let t = halfWidthAlnum(s).lowercased()
        return Kana.toHiragana(String(t.filter { !$0.isWhitespace }))
    }
}

extension Character {
    var isASCIIDigit: Bool { ("0"..."9").contains(self) }
    var isASCIILetter: Bool { ("a"..."z").contains(self) || ("A"..."Z").contains(self) }

    /// 漢字（CJK 統合漢字・拡張A・互換）と「々〆ヵヶ」。
    var isKanji: Bool {
        guard let u = unicodeScalars.first?.value else { return false }
        return (0x4E00...0x9FFF).contains(u) || (0x3400...0x4DBF).contains(u)
            || (0xF900...0xFAFF).contains(u) || u == 0x3005 || u == 0x3006
            || u == 0x30F5 || u == 0x30F6
    }
    var isHiragana: Bool {
        guard let u = unicodeScalars.first?.value else { return false }
        return (0x3041...0x309F).contains(u)
    }
    var isKatakana: Bool {
        guard let u = unicodeScalars.first?.value else { return false }
        return (0x30A0...0x30FF).contains(u) || (0x31F0...0x31FF).contains(u)
    }
    var isKana: Bool { isHiragana || isKatakana }
    var isJapanese: Bool { isKanji || isKana }
}
