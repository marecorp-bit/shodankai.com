import Foundation

/// 名刺の項目。
public enum CardField: String, Codable, Sendable, CaseIterable {
    case name, nameKana, company, companyKana, department, title
    case postalCode, address, phone, mobile, fax, email, website, other

    public var label: String {
        switch self {
        case .name: return "氏名"
        case .nameKana: return "ふりがな"
        case .company: return "会社名"
        case .companyKana: return "会社名ふりがな"
        case .department: return "部署"
        case .title: return "役職"
        case .postalCode: return "郵便番号"
        case .address: return "住所"
        case .phone: return "固定電話"
        case .mobile: return "携帯電話"
        case .fax: return "FAX"
        case .email: return "メール"
        case .website: return "Webサイト"
        case .other: return "その他"
        }
    }
}

/// OCR 結果から抽出した構造化データ。判別できない項目は空のまま（推測で補完しない）。
public struct ParsedCard: Codable, Hashable, Sendable {
    public var name: String = ""
    public var nameKana: String = ""
    public var company: String = ""
    public var companyKana: String = ""
    public var department: String = ""
    public var title: String = ""
    public var postalCode: String = ""
    public var address: String = ""
    public var phones: [String] = []
    public var mobiles: [String] = []
    public var faxes: [String] = []
    public var emails: [String] = []
    public var websites: [String] = []
    public var others: [String] = []
    /// 各項目の元になった行の OCR 信頼度。
    public var confidences: [CardField: Float] = [:]

    public init() {}

    public var isEmpty: Bool {
        name.isEmpty && company.isEmpty && department.isEmpty && title.isEmpty
            && address.isEmpty && phones.isEmpty && mobiles.isEmpty && faxes.isEmpty
            && emails.isEmpty && websites.isEmpty && others.isEmpty
    }

    /// 裏面など別の読み取り結果を統合する。既存の値は上書きせず、空欄だけ埋める。
    /// 複数値の項目は重複を除いて追加する。
    public mutating func merge(_ other: ParsedCard) {
        func fill(_ kp: WritableKeyPath<ParsedCard, String>, _ field: CardField) {
            if self[keyPath: kp].isEmpty, !other[keyPath: kp].isEmpty {
                self[keyPath: kp] = other[keyPath: kp]
                if let c = other.confidences[field] { confidences[field] = c }
            } else if !other[keyPath: kp].isEmpty, other[keyPath: kp] != self[keyPath: kp] {
                appendUnique(&others, other[keyPath: kp])
            }
        }
        fill(\.name, .name); fill(\.nameKana, .nameKana)
        fill(\.company, .company); fill(\.companyKana, .companyKana)
        fill(\.department, .department); fill(\.title, .title)
        fill(\.postalCode, .postalCode); fill(\.address, .address)
        for p in other.phones { appendUnique(&phones, p) }
        for p in other.mobiles { appendUnique(&mobiles, p) }
        for p in other.faxes { appendUnique(&faxes, p) }
        for e in other.emails { appendUnique(&emails, e) }
        for w in other.websites { appendUnique(&websites, w) }
        for o in other.others { appendUnique(&others, o) }
    }
}

@inline(__always)
func appendUnique(_ array: inout [String], _ value: String) {
    let v = value.trimmingCharacters(in: .whitespaces)
    guard !v.isEmpty, !array.contains(v) else { return }
    array.append(v)
}
