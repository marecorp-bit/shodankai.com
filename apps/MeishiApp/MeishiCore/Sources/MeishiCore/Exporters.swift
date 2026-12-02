import Foundation

/// 出力用の人物データ（DB モデルから変換して渡す）。
public struct ExportContact: Sendable, Hashable {
    public var name = ""
    public var nameKana = ""
    public var company = ""
    public var companyKana = ""
    public var department = ""
    public var title = ""
    public var industry = ""
    public var postalCode = ""
    public var address = ""
    public var phones: [String] = []
    public var mobiles: [String] = []
    public var faxes: [String] = []
    public var emails: [String] = []
    public var websites: [String] = []
    public var tags: [String] = []
    public var memo = ""
    public var others: [String] = []
    public var createdAt = Date()
    public var updatedAt = Date()

    public init() {}
}

public enum CSVExporter {
    public static let header = ["氏名", "ふりがな", "会社名", "会社名ふりがな", "部署", "役職", "業種", "郵便番号", "住所",
                                "電話", "携帯", "FAX", "メール", "Web", "タグ", "メモ", "その他", "登録日", "更新日"]

    static func escape(_ s: String) -> String {
        if s.contains(where: { $0 == "," || $0 == "\"" || $0 == "\n" || $0 == "\r" }) {
            return "\"" + s.replacingOccurrences(of: "\"", with: "\"\"") + "\""
        }
        return s
    }

    /// Excel で文字化けしないよう UTF-8 BOM 付き・CRLF で出力する。
    public static func export(_ contacts: [ExportContact]) -> Data {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ja_JP_POSIX")
        f.timeZone = TimeZone.current
        f.dateFormat = "yyyy-MM-dd HH:mm"
        var rows = [header.joined(separator: ",")]
        for c in contacts {
            let cols = [c.name, c.nameKana, c.company, c.companyKana, c.department, c.title, c.industry,
                        c.postalCode, c.address, c.phones.joined(separator: " / "), c.mobiles.joined(separator: " / "),
                        c.faxes.joined(separator: " / "), c.emails.joined(separator: " / "), c.websites.joined(separator: " / "),
                        c.tags.joined(separator: " / "), c.memo, c.others.joined(separator: " / "),
                        f.string(from: c.createdAt), f.string(from: c.updatedAt)]
            rows.append(cols.map(escape).joined(separator: ","))
        }
        var data = Data([0xEF, 0xBB, 0xBF])
        data.append((rows.joined(separator: "\r\n") + "\r\n").data(using: .utf8)!)
        return data
    }
}

public enum VCardExporter {
    static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: ",", with: "\\,")
            .replacingOccurrences(of: ";", with: "\\;")
    }

    /// "山田 太郎" → ("山田", "太郎")。区切りが無い場合は全体を姓に入れる（推測で分割しない）。
    public static func splitName(_ s: String) -> (family: String, given: String) {
        let parts = s.split(whereSeparator: { $0 == " " || $0 == "\u{3000}" }).map(String.init)
        if parts.count >= 2 {
            // 英字表記（Taro Yamada）は名・姓の順
            if parts.allSatisfy({ $0.allSatisfy { $0.isASCII } }) {
                return (parts.last!, parts.dropLast().joined(separator: " "))
            }
            return (parts[0], parts.dropFirst().joined(separator: " "))
        }
        return (s, "")
    }

    public static func vcard(for c: ExportContact) -> String {
        var lines = ["BEGIN:VCARD", "VERSION:3.0"]
        let n = splitName(c.name)
        lines.append("N:\(escape(n.family));\(escape(n.given));;;")
        lines.append("FN:\(escape(c.name.isEmpty ? c.company : c.name))")
        if !c.nameKana.isEmpty {
            let k = splitName(Kana.toKatakana(c.nameKana))
            lines.append("X-PHONETIC-LAST-NAME:\(escape(k.family))")
            if !k.given.isEmpty { lines.append("X-PHONETIC-FIRST-NAME:\(escape(k.given))") }
            lines.append("SORT-STRING:\(escape(c.nameKana))")
        }
        if !c.company.isEmpty || !c.department.isEmpty {
            lines.append("ORG:\(escape(c.company));\(escape(c.department))")
        }
        if !c.companyKana.isEmpty { lines.append("X-PHONETIC-ORG:\(escape(c.companyKana))") }
        if !c.title.isEmpty { lines.append("TITLE:\(escape(c.title))") }
        for p in c.phones { lines.append("TEL;TYPE=WORK,VOICE:\(escape(p))") }
        for p in c.mobiles { lines.append("TEL;TYPE=CELL,VOICE:\(escape(p))") }
        for p in c.faxes { lines.append("TEL;TYPE=WORK,FAX:\(escape(p))") }
        for e in c.emails { lines.append("EMAIL;TYPE=INTERNET,WORK:\(escape(e))") }
        if !c.address.isEmpty || !c.postalCode.isEmpty {
            lines.append("ADR;TYPE=WORK:;;\(escape(c.address));;;\(escape(c.postalCode));Japan")
        }
        for w in c.websites { lines.append("URL:\(escape(w))") }
        var note: [String] = []
        if !c.memo.isEmpty { note.append(c.memo) }
        if !c.industry.isEmpty { note.append("業種: \(c.industry)") }
        if !c.others.isEmpty { note.append(c.others.joined(separator: "\n")) }
        if !note.isEmpty { lines.append("NOTE:\(escape(note.joined(separator: "\n")))") }
        if !c.tags.isEmpty { lines.append("CATEGORIES:\(c.tags.map(escape).joined(separator: ","))") }
        lines.append("END:VCARD")
        return lines.joined(separator: "\r\n") + "\r\n"
    }

    public static func export(_ contacts: [ExportContact]) -> Data {
        contacts.map(vcard(for:)).joined().data(using: .utf8)!
    }
}
