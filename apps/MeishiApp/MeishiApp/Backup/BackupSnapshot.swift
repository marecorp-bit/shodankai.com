import Foundation
import SwiftData

/// バックアップ用の全データ（関連は ID で表す）。
struct BackupSnapshot: Codable {
    var formatVersion = 1
    var createdAt = Date()
    var industries: [IndustryDTO]
    var companies: [CompanyDTO]
    var tags: [TagDTO]
    var people: [PersonDTO]
    var scans: [ScanDTO]
    var history: [HistoryDTO]

    struct IndustryDTO: Codable { var id: UUID; var name: String; var sortOrder: Int }
    struct CompanyDTO: Codable {
        var id: UUID; var name: String; var nameKana: String; var exactKey: String; var aliasKeys: [String]
        var memo: String; var createdAt: Date; var industryID: UUID?
    }
    struct TagDTO: Codable { var id: UUID; var name: String }
    struct PersonDTO: Codable {
        var id: UUID; var name: String; var nameKana: String; var nameKanaEstimate: String
        var companyName: String; var companyKana: String; var department: String; var title: String
        var postalCode: String; var address: String
        var phones: [String]; var mobiles: [String]; var faxes: [String]; var emails: [String]; var websites: [String]
        var otherInfo: [String]; var memo: String
        var statusRaw: String; var initialVerdictRaw: String; var issuesData: Data?; var duplicateCandidateIDs: [UUID]
        var ocrSnapshotData: Data?; var verified: Bool
        var createdAt: Date; var updatedAt: Date
        var companyID: UUID?; var tagIDs: [UUID]
    }
    struct ScanDTO: Codable {
        var id: UUID; var personID: UUID?; var sideRaw: String; var originalFile: String; var processedFile: String
        var ocrText: String; var ocrLinesData: Data?; var parsedData: Data?; var attemptSummary: String
        var ocrConfidence: Double; var processed: Bool; var createdAt: Date
    }
    struct HistoryDTO: Codable {
        var id: UUID; var personID: UUID?; var date: Date; var field: String; var oldValue: String; var newValue: String; var source: String
    }

    @MainActor
    static func make(from context: ModelContext) throws -> BackupSnapshot {
        let industries = try context.fetch(FetchDescriptor<Industry>())
        let companies = try context.fetch(FetchDescriptor<Company>())
        let tags = try context.fetch(FetchDescriptor<Tag>())
        let people = try context.fetch(FetchDescriptor<Person>())
        let scans = try context.fetch(FetchDescriptor<CardScan>())
        let history = try context.fetch(FetchDescriptor<EditRecord>())
        return BackupSnapshot(
            industries: industries.map { IndustryDTO(id: $0.id, name: $0.name, sortOrder: $0.sortOrder) },
            companies: companies.map { CompanyDTO(id: $0.id, name: $0.name, nameKana: $0.nameKana, exactKey: $0.exactKey,
                                                  aliasKeys: $0.aliasKeys, memo: $0.memo, createdAt: $0.createdAt, industryID: $0.industry?.id) },
            tags: tags.map { TagDTO(id: $0.id, name: $0.name) },
            people: people.map { p in
                PersonDTO(id: p.id, name: p.name, nameKana: p.nameKana, nameKanaEstimate: p.nameKanaEstimate,
                          companyName: p.companyName, companyKana: p.companyKana, department: p.department, title: p.title,
                          postalCode: p.postalCode, address: p.address, phones: p.phones, mobiles: p.mobiles, faxes: p.faxes,
                          emails: p.emails, websites: p.websites, otherInfo: p.otherInfo, memo: p.memo,
                          statusRaw: p.statusRaw, initialVerdictRaw: p.initialVerdictRaw, issuesData: p.issuesData,
                          duplicateCandidateIDs: p.duplicateCandidateIDs, ocrSnapshotData: p.ocrSnapshotData, verified: p.verified,
                          createdAt: p.createdAt, updatedAt: p.updatedAt, companyID: p.company?.id, tagIDs: p.tags.map(\.id))
            },
            scans: scans.map { s in
                ScanDTO(id: s.id, personID: s.person?.id, sideRaw: s.sideRaw, originalFile: s.originalFile, processedFile: s.processedFile,
                        ocrText: s.ocrText, ocrLinesData: s.ocrLinesData, parsedData: s.parsedData, attemptSummary: s.attemptSummary,
                        ocrConfidence: s.ocrConfidence, processed: s.processed, createdAt: s.createdAt)
            },
            history: history.map { h in
                HistoryDTO(id: h.id, personID: h.person?.id, date: h.date, field: h.field, oldValue: h.oldValue, newValue: h.newValue, source: h.source)
            }
        )
    }

    @MainActor
    func insert(into context: ModelContext) {
        var industryMap: [UUID: Industry] = [:]
        for d in industries {
            let i = Industry(name: d.name, sortOrder: d.sortOrder); i.id = d.id
            context.insert(i); industryMap[d.id] = i
        }
        var companyMap: [UUID: Company] = [:]
        for d in companies {
            let c = Company(name: d.name); c.id = d.id; c.nameKana = d.nameKana; c.exactKey = d.exactKey
            c.aliasKeys = d.aliasKeys; c.memo = d.memo; c.createdAt = d.createdAt
            context.insert(c)
            c.industry = d.industryID.flatMap { industryMap[$0] }
            companyMap[d.id] = c
        }
        var tagMap: [UUID: Tag] = [:]
        for d in tags { let t = Tag(name: d.name); t.id = d.id; context.insert(t); tagMap[d.id] = t }
        var personMap: [UUID: Person] = [:]
        for d in people {
            let p = Person()
            p.id = d.id; p.name = d.name; p.nameKana = d.nameKana; p.nameKanaEstimate = d.nameKanaEstimate
            p.companyName = d.companyName; p.companyKana = d.companyKana; p.department = d.department; p.title = d.title
            p.postalCode = d.postalCode; p.address = d.address; p.phones = d.phones; p.mobiles = d.mobiles; p.faxes = d.faxes
            p.emails = d.emails; p.websites = d.websites; p.otherInfo = d.otherInfo; p.memo = d.memo
            p.statusRaw = d.statusRaw; p.initialVerdictRaw = d.initialVerdictRaw; p.issuesData = d.issuesData
            p.duplicateCandidateIDs = d.duplicateCandidateIDs; p.ocrSnapshotData = d.ocrSnapshotData; p.verified = d.verified
            p.createdAt = d.createdAt; p.updatedAt = d.updatedAt
            context.insert(p)
            p.company = d.companyID.flatMap { companyMap[$0] }
            p.tags = d.tagIDs.compactMap { tagMap[$0] }
            personMap[d.id] = p
        }
        for d in scans {
            let s = CardScan(side: .front, originalFile: d.originalFile)
            s.id = d.id; s.sideRaw = d.sideRaw; s.processedFile = d.processedFile; s.ocrText = d.ocrText
            s.ocrLinesData = d.ocrLinesData; s.parsedData = d.parsedData; s.attemptSummary = d.attemptSummary
            s.ocrConfidence = d.ocrConfidence; s.processed = d.processed; s.createdAt = d.createdAt
            context.insert(s)
            s.person = d.personID.flatMap { personMap[$0] }
        }
        for d in history {
            let h = EditRecord(field: d.field, oldValue: d.oldValue, newValue: d.newValue, source: d.source)
            h.id = d.id; h.date = d.date
            context.insert(h)
            h.person = d.personID.flatMap { personMap[$0] }
        }
        for p in personMap.values { p.refreshDerived() }
    }
}
