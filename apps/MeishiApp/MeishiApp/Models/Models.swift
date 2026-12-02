import Foundation
import SwiftData
import MeishiCore

/// 名刺（人物）の状態。
enum CardStatus: String, Codable, CaseIterable {
    /// OCR 処理待ち・処理中（画像は保存済み）
    case processing
    /// 登録済み
    case registered
    /// 要確認（分類の問題・重複の可能性など）
    case needsReview
    /// 読み取り失敗（画像のみ保存）
    case failed

    var label: String {
        switch self {
        case .processing: return "処理中"
        case .registered: return "登録済み"
        case .needsReview: return "要確認"
        case .failed: return "読み取り失敗"
        }
    }
}

@Model
final class Person {
    var id: UUID = UUID()
    var name: String = ""
    /// 確定したふりがな（名刺に記載、または利用者が入力・確定したもの）
    var nameKana: String = ""
    /// 端末内の辞書で推定した読み（未確定。並び替えにのみ使う）
    var nameKanaEstimate: String = ""
    /// 名刺に記載された会社名（原文）
    var companyName: String = ""
    var companyKana: String = ""
    var department: String = ""
    var title: String = ""
    var postalCode: String = ""
    var address: String = ""
    var phones: [String] = []
    var mobiles: [String] = []
    var faxes: [String] = []
    var emails: [String] = []
    var websites: [String] = []
    var otherInfo: [String] = []
    var memo: String = ""

    var statusRaw: String = CardStatus.processing.rawValue
    /// 初回の自動判定結果（精度レポート用）
    var initialVerdictRaw: String = ""
    /// 品質チェックで見つかった問題（[QualityIssue] の JSON）
    var issuesData: Data?
    /// 重複の可能性がある既存人物
    var duplicateCandidateIDs: [UUID] = []
    /// OCR が抽出した直後の値（ParsedCard の JSON）。修正との比較で精度を測る。
    var ocrSnapshotData: Data?
    /// 利用者が内容を確認済みか（精度レポートの母数）
    var verified: Bool = false

    var createdAt: Date = Date()
    var updatedAt: Date = Date()

    // 検索・並び替え用の派生値
    var sortKey: String = ""
    var section: String = Kana.otherSection
    var searchText: String = ""

    var company: Company?
    @Relationship(deleteRule: .nullify, inverse: \Tag.people) var tags: [Tag] = []
    @Relationship(deleteRule: .cascade, inverse: \CardScan.person) var scans: [CardScan] = []
    @Relationship(deleteRule: .cascade, inverse: \EditRecord.person) var history: [EditRecord] = []

    init() {}

    var status: CardStatus {
        get { CardStatus(rawValue: statusRaw) ?? .needsReview }
        set { statusRaw = newValue.rawValue }
    }

    var issues: [QualityIssue] {
        get { issuesData.flatMap { try? JSONDecoder().decode([QualityIssue].self, from: $0) } ?? [] }
        set { issuesData = try? JSONEncoder().encode(newValue) }
    }

    var ocrSnapshot: ParsedCard? {
        get { ocrSnapshotData.flatMap { try? JSONDecoder().decode(ParsedCard.self, from: $0) } }
        set { ocrSnapshotData = newValue.flatMap { try? JSONEncoder().encode($0) } }
    }

    var frontScan: CardScan? { scans.filter { $0.side == .front }.sorted { $0.createdAt < $1.createdAt }.first }
    var backScan: CardScan? { scans.filter { $0.side == .back }.sorted { $0.createdAt < $1.createdAt }.last }

    var displayName: String { name.isEmpty ? (companyName.isEmpty ? "（氏名未登録）" : companyName) : name }
    var displayCompany: String { company?.name ?? companyName }
    var primaryPhone: String? { mobiles.first ?? phones.first }
    var industryName: String { company?.industry?.name ?? "" }
}

@Model
final class Company {
    var id: UUID = UUID()
    var name: String = ""
    var nameKana: String = ""
    /// CompanyMatcher.exactKey
    var exactKey: String = ""
    /// 統合した表記の exactKey（再編集で別会社に分かれないように）
    var aliasKeys: [String] = []
    var memo: String = ""
    var createdAt: Date = Date()
    var industry: Industry?
    @Relationship(deleteRule: .nullify, inverse: \Person.company) var people: [Person] = []

    init(name: String) {
        self.name = name
        self.exactKey = CompanyMatcher.exactKey(name)
    }

    var sortKey: String {
        Kana.sortKey(reading: nameKana, fallback: CompanyMatcher.looseKey(name))
    }
    var registeredPeople: [Person] { people.filter { $0.status == .registered } }
}

@Model
final class Industry {
    var id: UUID = UUID()
    var name: String = ""
    var sortOrder: Int = 0
    @Relationship(deleteRule: .nullify, inverse: \Company.industry) var companies: [Company] = []

    init(name: String, sortOrder: Int) {
        self.name = name; self.sortOrder = sortOrder
    }

    static let defaults = ["製造業", "食品", "卸売業", "小売業", "IT・システム", "建設業", "不動産", "金融", "サービス業", "その他"]
}

@Model
final class Tag {
    var id: UUID = UUID()
    var name: String = ""
    var people: [Person] = []
    init(name: String) { self.name = name }
}

/// 名刺 1 面分の画像と OCR 結果。画像はファイルとして保存し、ここではファイル名だけを持つ。
@Model
final class CardScan {
    var id: UUID = UUID()
    var sideRaw: String = CardSide.front.rawValue
    /// 撮影したままの画像
    var originalFile: String = ""
    /// 補正後の画像（未処理なら空）
    var processedFile: String = ""
    /// OCR 原文
    var ocrText: String = ""
    /// OCR 行データ（[OCRLine] の JSON：文字列・座標・信頼度）
    var ocrLinesData: Data?
    /// 抽出結果（ParsedCard の JSON）
    var parsedData: Data?
    /// 試した画像処理と結果の要約
    var attemptSummary: String = ""
    var ocrConfidence: Double = 0
    var processed: Bool = false
    var createdAt: Date = Date()
    var person: Person?

    init(side: CardSide, originalFile: String) {
        self.sideRaw = side.rawValue
        self.originalFile = originalFile
    }

    var side: CardSide { CardSide(rawValue: sideRaw) ?? .front }
    var displayFile: String { processedFile.isEmpty ? originalFile : processedFile }
}

/// 修正履歴。
@Model
final class EditRecord {
    var id: UUID = UUID()
    var date: Date = Date()
    var field: String = ""
    var oldValue: String = ""
    var newValue: String = ""
    /// "user" / "merge" / "ocr-back" など
    var source: String = "user"
    var person: Person?

    init(field: String, oldValue: String, newValue: String, source: String) {
        self.field = field; self.oldValue = oldValue; self.newValue = newValue; self.source = source
    }
}

enum AppSchema {
    static let models: [any PersistentModel.Type] = [Person.self, Company.self, Industry.self, Tag.self, CardScan.self, EditRecord.self]
}
