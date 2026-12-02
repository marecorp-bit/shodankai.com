import Foundation
import SwiftUI
import SwiftData
import UniformTypeIdentifiers
import Security
import MeishiCore

/// CSV・VCF・画像の書き出し。
enum ExportService {
    @MainActor
    static func registeredPeople(_ context: ModelContext) -> [Person] {
        let registered = CardStatus.registered.rawValue
        let d = FetchDescriptor<Person>(predicate: #Predicate { $0.statusRaw == registered }, sortBy: [SortDescriptor(\.sortKey)])
        return (try? context.fetch(d)) ?? []
    }

    static func tempURL(_ name: String) -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: name)
        try? FileManager.default.removeItem(at: url)
        return url
    }

    @MainActor
    static func csv(_ context: ModelContext) throws -> URL {
        let url = tempURL("名刺一覧.csv")
        try CSVExporter.export(registeredPeople(context).map(\.exportContact)).write(to: url, options: .completeFileProtection)
        return url
    }

    @MainActor
    static func vcf(_ context: ModelContext) throws -> URL {
        let url = tempURL("名刺一覧.vcf")
        try VCardExporter.export(registeredPeople(context).map(\.exportContact)).write(to: url, options: .completeFileProtection)
        return url
    }

    /// 名刺画像を「氏名_会社_表.jpg」の名前でフォルダにまとめる。
    @MainActor
    static func imagesFolder(_ context: ModelContext) throws -> FileWrapper {
        let root = FileWrapper(directoryWithFileWrappers: [:])
        root.preferredFilename = "名刺画像"
        var used = Set<String>()
        for p in registeredPeople(context) {
            for s in p.scans {
                guard let data = ImageStore.load(s.displayFile) else { continue }
                var base = [p.name, p.displayCompany, s.side.label].filter { !$0.isEmpty }.joined(separator: "_")
                base = base.replacingOccurrences(of: "/", with: "／").replacingOccurrences(of: ":", with: "：")
                var name = base + ".jpg"
                var n = 2
                while used.contains(name) { name = "\(base)_\(n).jpg"; n += 1 }
                used.insert(name)
                let fw = FileWrapper(regularFileWithContents: data)
                fw.preferredFilename = name
                root.addFileWrapper(fw)
            }
        }
        return root
    }
}

/// フォルダを書き出すための FileDocument。
struct FolderDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.folder] }
    var wrapper: FileWrapper
    init(wrapper: FileWrapper) { self.wrapper = wrapper }
    init(configuration: ReadConfiguration) throws { wrapper = configuration.file }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { wrapper }
}

/// 共有シート。
struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

/// バックアップ用パスワードをこの端末のキーチェーンに保存する（任意）。
/// kSecAttrAccessibleWhenUnlockedThisDeviceOnly: 端末のロック解除中のみ読め、他の端末や iCloud キーチェーンへ移らない。
enum KeychainStore {
    private static let service = "app.meishi.backup"
    private static let account = "backup-password"

    static func save(_ password: String) -> Bool {
        delete()
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecValueData as String: Data(password.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func load() -> String? {
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    @discardableResult
    static func delete() -> Bool {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        return SecItemDelete(q as CFDictionary) == errSecSuccess
    }
}
