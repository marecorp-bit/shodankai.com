import Foundation

/// ふりがな・五十音インデックス関連。
public enum Kana {
    /// 五十音インデックス（右端に表示するもの）。読みが判定できないものは `otherSection`。
    public static let sections = ["あ", "か", "さ", "た", "な", "は", "ま", "や", "ら", "わ"]
    public static let otherSection = "他"
    public static var allSections: [String] { sections + [otherSection] }

    private static let rows: [(String, String)] = [
        ("あ", "ぁあぃいぅうぇえぉおゔ"),
        ("か", "かがきぎくぐけげこごゕゖ"),
        ("さ", "さざしじすずせぜそぞ"),
        ("た", "ただちぢっつづてでとど"),
        ("な", "なにぬねの"),
        ("は", "はばぱひびぴふぶぷへべぺほぼぽ"),
        ("ま", "まみむめも"),
        ("や", "ゃやゅゆょよ"),
        ("ら", "らりるれろ"),
        ("わ", "ゎわゐゑをん"),
    ]
    private static let sectionTable: [Character: String] = {
        var t: [Character: String] = [:]
        for (sec, chars) in rows { for c in chars { t[c] = sec } }
        return t
    }()

    /// カタカナ → ひらがな。
    public static func toHiragana(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.unicodeScalars {
            if (0x30A1...0x30F6).contains(u.value) {
                out.append(Unicode.Scalar(u.value - 0x60)!)
            } else {
                out.append(u)
            }
        }
        return String(out)
    }

    /// ひらがな → カタカナ。
    public static func toKatakana(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.unicodeScalars {
            if (0x3041...0x3096).contains(u.value) {
                out.append(Unicode.Scalar(u.value + 0x60)!)
            } else {
                out.append(u)
            }
        }
        return String(out)
    }

    /// ひらがな・カタカナ（長音・中点・空白を含む）だけで構成されているか。
    public static func isKanaOnly(_ s: String) -> Bool {
        let t = s.filter { !$0.isWhitespace && $0 != "・" && $0 != "ー" && $0 != "=" }
        return !t.isEmpty && t.allSatisfy { $0.isKana }
    }

    /// 読み（ひらがな/カタカナ）から五十音インデックスを求める。
    public static func section(forReading reading: String) -> String {
        let h = toHiragana(reading.trimmingCharacters(in: .whitespacesAndNewlines))
        guard let first = h.first else { return otherSection }
        return sectionTable[first] ?? otherSection
    }

    /// 並び替え用のキー。ひらがな化して空白を除く。読みが無い場合は末尾に回す。
    public static func sortKey(reading: String, fallback: String) -> String {
        let r = toHiragana(reading).filter { !$0.isWhitespace }
        if !r.isEmpty, section(forReading: r) != otherSection {
            return r
        }
        // 「他」グループは末尾。U+FFFF より小さい私用領域の文字を先頭に付けて後ろに並べる。
        let f = toHiragana(fallback).filter { !$0.isWhitespace }
        if !f.isEmpty, section(forReading: f) != otherSection { return f }
        return "\u{F8FF}" + (r.isEmpty ? f : r).lowercased()
    }
}
