import Foundation
import SwiftData
import MeishiCore

/// SwiftData の保存先と共通操作。
enum DataStore {
    static var storeURL: URL { ImageStore.baseDirectory.appending(path: "Meishi.store") }

    static func makeContainer() throws -> ModelContainer {
        let schema = Schema(AppSchema.models)
        // cloudKitDatabase: .none … iCloud 同期は行わない（端末内のみ）
        let config = ModelConfiguration(schema: schema, url: storeURL, allowsSave: true, cloudKitDatabase: .none)
        return try ModelContainer(for: schema, configurations: [config])
    }

    /// 初回起動時に業種カテゴリーを登録する。
    @MainActor
    static func seedIfNeeded(_ context: ModelContext) {
        let count = (try? context.fetchCount(FetchDescriptor<Industry>())) ?? 0
        guard count == 0 else { return }
        for (i, name) in Industry.defaults.enumerated() {
            context.insert(Industry(name: name, sortOrder: i))
        }
        try? context.save()
    }

    /// 会社名から会社を探す（完全一致キーまたは統合済みの別表記）。見つからなければ作成する。
    /// 表記揺れ（前株/後株など）は自動で同一視しない。
    @MainActor
    static func company(named rawName: String, in context: ModelContext) -> Company? {
        let name = rawName.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return nil }
        let key = CompanyMatcher.exactKey(name)
        let all = (try? context.fetch(FetchDescriptor<Company>())) ?? []
        if let c = all.first(where: { $0.exactKey == key || $0.aliasKeys.contains(key) }) { return c }
        let c = Company(name: name)
        context.insert(c)
        return c
    }

    /// 人物の会社リンクを会社名に合わせて更新し、空になった会社を削除する。
    @MainActor
    static func relinkCompany(for person: Person, in context: ModelContext) {
        let old = person.company
        let new = company(named: person.companyName, in: context)
        if old?.id != new?.id {
            person.company = new
            if let old, old.people.allSatisfy({ $0.id == person.id }) {
                context.delete(old)
            }
        }
        if let new, new.nameKana.isEmpty, !person.companyKana.isEmpty { new.nameKana = person.companyKana }
    }

    /// 重複の可能性がある人物を探す。
    @MainActor
    static func duplicateMatches(for person: Person, in context: ModelContext) -> [DuplicateMatch] {
        let registered = CardStatus.registered.rawValue
        let review = CardStatus.needsReview.rawValue
        let descriptor = FetchDescriptor<Person>(predicate: #Predicate { $0.statusRaw == registered || $0.statusRaw == review })
        let others = ((try? context.fetch(descriptor)) ?? []).filter { $0.id != person.id }
        return DuplicateDetector.findMatches(for: person.fingerprint, in: others.map(\.fingerprint))
    }

    @MainActor
    static func person(id: UUID, in context: ModelContext) -> Person? {
        var d = FetchDescriptor<Person>(predicate: #Predicate { $0.id == id })
        d.fetchLimit = 1
        return try? context.fetch(d).first
    }

    /// 人物を削除する（画像ファイルも削除）。
    @MainActor
    static func delete(_ person: Person, in context: ModelContext) {
        for s in person.scans {
            ImageStore.delete(s.originalFile)
            ImageStore.delete(s.processedFile)
        }
        let company = person.company
        context.delete(person)
        if let company, company.people.allSatisfy({ $0.id == person.id }) { context.delete(company) }
        try? context.save()
    }

    /// 全データ削除。
    @MainActor
    static func deleteAll(in context: ModelContext) throws {
        try context.delete(model: EditRecord.self)
        try context.delete(model: CardScan.self)
        try context.delete(model: Person.self)
        try context.delete(model: Company.self)
        try context.delete(model: Tag.self)
        try context.delete(model: Industry.self)
        try context.save()
        ImageStore.deleteAll()
        seedIfNeeded(context)
    }

    /// データの整合性チェック（連続取り込みテスト用）。
    struct IntegrityReport {
        var people = 0
        var scans = 0
        var stuckProcessing = 0
        var missingOriginals = 0
        var missingProcessed = 0
        var peopleWithoutScans = 0
        var orphanFiles = 0
        var isHealthy: Bool { stuckProcessing == 0 && missingOriginals == 0 && missingProcessed == 0 }
    }

    @MainActor
    static func checkIntegrity(in context: ModelContext, ignoringQueued queued: Set<UUID>) -> IntegrityReport {
        var r = IntegrityReport()
        let people = (try? context.fetch(FetchDescriptor<Person>())) ?? []
        let scans = (try? context.fetch(FetchDescriptor<CardScan>())) ?? []
        r.people = people.count
        r.scans = scans.count
        r.stuckProcessing = people.filter { $0.status == .processing && !queued.contains($0.id) }.count
        r.peopleWithoutScans = people.filter { $0.scans.isEmpty }.count
        var referenced = Set<String>()
        for s in scans {
            referenced.insert(s.originalFile); referenced.insert(s.processedFile)
            if !ImageStore.exists(s.originalFile) { r.missingOriginals += 1 }
            if s.processed && !s.processedFile.isEmpty && !ImageStore.exists(s.processedFile) { r.missingProcessed += 1 }
        }
        r.orphanFiles = ImageStore.allFiles().filter { !referenced.contains($0) }.count
        return r
    }
}
