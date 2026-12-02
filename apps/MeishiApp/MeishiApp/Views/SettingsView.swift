import SwiftUI
import SwiftData
import UniformTypeIdentifiers
import MeishiCore

struct SettingsView: View {
    @Environment(\.modelContext) private var context
    @AppStorage(AppSettings.Key.autoRegister) private var autoRegister = true
    @AppStorage(AppSettings.Key.minConfidence) private var minConfidence = 0.3
    @AppStorage(AppSettings.Key.allowMissingCompany) private var allowMissingCompany = false
    @AppStorage(AppSettings.Key.retryEnabled) private var retryEnabled = true
    @AppStorage(AppSettings.Key.languageCorrection) private var languageCorrection = true
    @AppStorage(AppSettings.Key.captureSound) private var captureSound = true
    @AppStorage(AppSettings.Key.appLock) private var appLock = false
    @AppStorage(AppSettings.Key.hideInAppSwitcher) private var hideInAppSwitcher = true
    @AppStorage(AppSettings.Key.excludeFromDeviceBackup) private var excludeFromDeviceBackup = false

    @State private var shareURL: URL?
    @State private var folderDoc: FolderDocument?
    @State private var exportingFolder = false
    @State private var errorMessage: String?
    @State private var storage: (images: Int64, db: Int64)?
    @State private var confirmDeleteAll = false
    @State private var deleteConfirmText = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    NavigationLink { BackupView(mode: .backup) } label: { Label("データをバックアップ", systemImage: "lock.doc") }
                    NavigationLink { BackupView(mode: .restore) } label: { Label("バックアップから復元", systemImage: "arrow.counterclockwise") }
                } header: { Text("バックアップ") } footer: {
                    Text("画像とデータをまとめ、パスワードで暗号化した 1 つのファイルに書き出します。自動同期は行いません。保存先（ファイルアプリ・AirDrop など）は書き出し時に選べます。")
                }
                Section("書き出し") {
                    Button { export { try ExportService.csv(context) } } label: { Label("CSV 出力", systemImage: "tablecells") }
                    Button { export { try ExportService.vcf(context) } } label: { Label("VCF（連絡先）出力", systemImage: "person.crop.rectangle.stack") }
                    Button {
                        do { folderDoc = FolderDocument(wrapper: try ExportService.imagesFolder(context)); exportingFolder = true }
                        catch { errorMessage = error.localizedDescription }
                    } label: { Label("名刺画像を出力", systemImage: "photo.stack") }
                }
                Section("OCR 設定") {
                    Toggle("品質チェックを通過したら自動登録", isOn: $autoRegister)
                    Toggle("読み取りが不十分なら補正を変えて再解析", isOn: $retryEnabled)
                    Toggle("会社名が無い名刺も自動登録", isOn: $allowMissingCompany)
                    Toggle("OCR の言語補正", isOn: $languageCorrection)
                    VStack(alignment: .leading) {
                        Text("要確認にする信頼度の基準: \(Int(minConfidence * 100))%")
                        Slider(value: $minConfidence, in: 0.1...0.9, step: 0.05)
                        Text("氏名・会社名の OCR 信頼度がこの値未満なら要確認にします。").font(.caption).foregroundStyle(.secondary)
                    }
                    Toggle("撮影音", isOn: $captureSound)
                    if !VisionOCR.supportsJapanese {
                        Label("この端末は日本語 OCR に対応していません（iOS 16 以降が必要）", systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.red).font(.footnote)
                    }
                }
                Section("カテゴリー") {
                    NavigationLink("業種の管理") { IndustryManageView() }
                    NavigationLink("要確認リスト") { ReviewListView() }
                }
                Section("精度とテスト") {
                    NavigationLink { AccuracyReportView() } label: { Label("読み取り精度レポート", systemImage: "chart.bar.doc.horizontal") }
                }
                Section {
                    Toggle("起動時に Face ID / パスコードでロック", isOn: $appLock)
                    Toggle("アプリ切り替え画面で内容を隠す", isOn: $hideInAppSwitcher)
                    Toggle("端末の iCloud バックアップから除外", isOn: $excludeFromDeviceBackup)
                        .onChange(of: excludeFromDeviceBackup) { _, v in ImageStore.setExcludedFromDeviceBackup(v) }
                } header: { Text("プライバシー") } footer: {
                    Text("名刺の画像と OCR は端末内だけで処理され、外部のサーバーには送信されません。このアプリは通信を行いません。")
                }
                Section("ストレージ") {
                    if let storage {
                        LabeledContent("名刺画像", value: ByteCountFormatter.string(fromByteCount: storage.images, countStyle: .file))
                        LabeledContent("データベース", value: ByteCountFormatter.string(fromByteCount: storage.db, countStyle: .file))
                    } else {
                        ProgressView()
                    }
                }
                Section {
                    Button("すべてのデータを削除", role: .destructive) { confirmDeleteAll = true }
                }
            }
            .navigationTitle("設定")
            .task { await loadStorage() }
            .sheet(item: Binding(get: { shareURL.map(IdentifiedURL.init) }, set: { shareURL = $0?.url })) { item in
                ShareSheet(items: [item.url])
            }
            .fileExporter(isPresented: $exportingFolder, document: folderDoc, contentType: .folder, defaultFilename: "名刺画像") { result in
                if case .failure(let e) = result { errorMessage = e.localizedDescription }
            }
            .alert("エラー", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
                Button("OK") {}
            } message: { Text(errorMessage ?? "") }
            .alert("すべてのデータを削除", isPresented: $confirmDeleteAll) {
                TextField("「削除」と入力", text: $deleteConfirmText)
                Button("削除", role: .destructive) {
                    if deleteConfirmText == "削除" {
                        do { try DataStore.deleteAll(in: context) } catch { errorMessage = error.localizedDescription }
                        Task { await loadStorage() }
                    }
                    deleteConfirmText = ""
                }
                Button("キャンセル", role: .cancel) { deleteConfirmText = "" }
            } message: {
                Text("名刺・会社・画像がすべて削除され、元に戻せません。先にバックアップを取ってください。確認のため「削除」と入力してください。")
            }
        }
    }

    private func export(_ make: () throws -> URL) {
        do { shareURL = try make() } catch { errorMessage = error.localizedDescription }
    }

    private func loadStorage() async {
        storage = await Task.detached {
            let images = ImageStore.directorySize(ImageStore.imagesDirectory)
            let base = ImageStore.directorySize(ImageStore.baseDirectory)
            return (images, max(0, base - images))
        }.value
    }
}

struct IdentifiedURL: Identifiable { let url: URL; var id: URL { url } }

struct IndustryManageView: View {
    @Environment(\.modelContext) private var context
    @Query(sort: \Industry.sortOrder) private var industries: [Industry]
    @State private var newName = ""

    var body: some View {
        List {
            Section {
                ForEach(industries) { i in
                    HStack {
                        Text(i.name)
                        Spacer()
                        Text("\(i.companies.count)社").foregroundStyle(.secondary)
                    }
                }
                .onDelete { idx in
                    for i in idx { context.delete(industries[i]) }
                    try? context.save()
                }
            } footer: { Text("業種は会社ごとに設定し、所属する人物にも反映されます。") }
            Section {
                HStack {
                    TextField("業種を追加", text: $newName)
                    Button("追加") {
                        let n = newName.trimmingCharacters(in: .whitespaces)
                        guard !n.isEmpty else { return }
                        context.insert(Industry(name: n, sortOrder: (industries.map(\.sortOrder).max() ?? 0) + 1))
                        try? context.save()
                        newName = ""
                    }
                }
            }
        }
        .navigationTitle("業種")
    }
}

/// バックアップ・復元画面。
struct BackupView: View {
    enum Mode { case backup, restore }
    let mode: Mode
    @Environment(\.modelContext) private var context
    @State private var password = ""
    @State private var confirm = ""
    @State private var savePassword = false
    @State private var working = false
    @State private var message: String?
    @State private var shareURL: URL?
    @State private var importing = false
    @State private var pendingRestore: (BackupSnapshot, URL)?
    @State private var confirmRestore = false

    var body: some View {
        Form {
            Section {
                SecureField("パスワード（8文字以上）", text: $password)
                if mode == .backup {
                    SecureField("パスワード（確認）", text: $confirm)
                    Toggle("パスワードをこの端末に保存", isOn: $savePassword)
                }
                if KeychainStore.load() != nil {
                    Button("保存済みのパスワードを使う") { password = KeychainStore.load() ?? ""; confirm = password }
                }
            } footer: {
                Text(mode == .backup
                     ? "パスワードを忘れると復元できません。保存する場合は、この端末のキーチェーン（この端末でのみ読める設定）に保存されます。機種変更に備え、パスワードは別途控えてください。"
                     : "バックアップ作成時のパスワードを入力し、ファイルを選んでください。現在のデータはバックアップの内容に置き換わります。")
            }
            Section {
                Button {
                    mode == .backup ? runBackup() : (importing = true)
                } label: {
                    HStack {
                        if working { ProgressView().padding(.trailing, 6) }
                        Text(mode == .backup ? "バックアップを作成" : "バックアップファイルを選ぶ")
                    }
                }
                .disabled(working || password.count < 8 || (mode == .backup && password != confirm))
            }
            if let message { Section { Text(message).font(.footnote) } }
        }
        .navigationTitle(mode == .backup ? "バックアップ" : "復元")
        .sheet(item: Binding(get: { shareURL.map(IdentifiedURL.init) }, set: { shareURL = $0?.url })) { item in
            ShareSheet(items: [item.url])
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data, .item]) { result in
            switch result {
            case .success(let url): runDecrypt(url)
            case .failure(let e): message = e.localizedDescription
            }
        }
        .alert("データを置き換えますか？", isPresented: $confirmRestore) {
            Button("復元する", role: .destructive) { runRestore() }
            Button("キャンセル", role: .cancel) {
                if let tmp = pendingRestore?.1 { try? FileManager.default.removeItem(at: tmp) }
                pendingRestore = nil
            }
        } message: {
            if let s = pendingRestore?.0 {
                Text("バックアップ（\(s.createdAt.formatted(date: .abbreviated, time: .shortened))）: 名刺 \(s.people.count) 件、画像 \(s.scans.count) 面。現在のデータはすべて置き換わります。")
            }
        }
    }

    private func runBackup() {
        working = true; message = nil
        Task {
            do {
                let url = try await BackupService.exportBackup(context: context, password: password)
                if savePassword { _ = KeychainStore.save(password) }
                shareURL = url
                message = "バックアップを作成しました。保存先を選んでください。"
            } catch { message = error.localizedDescription }
            working = false
        }
    }

    private func runDecrypt(_ url: URL) {
        working = true; message = "復号・検証しています…"
        Task {
            do {
                pendingRestore = try await BackupService.decryptBackup(url: url, password: password)
                message = "検証が完了しました。"
                confirmRestore = true
            } catch { message = error.localizedDescription }
            working = false
        }
    }

    private func runRestore() {
        guard let pending = pendingRestore else { return }
        let (snapshot, dir) = pending
        do {
            try BackupService.restore(snapshot, imagesFrom: dir, context: context)
            message = "復元しました（名刺 \(snapshot.people.count) 件）。"
        } catch { message = "復元に失敗しました: \(error.localizedDescription)" }
        pendingRestore = nil
    }
}
