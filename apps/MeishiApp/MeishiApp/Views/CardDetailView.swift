import SwiftUI
import SwiftData
import PhotosUI
import MeishiCore

/// 名刺詳細画面。
struct CardDetailView: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(ScanPipeline.self) private var pipeline
    @Bindable var person: Person

    @State private var editing = false
    @State private var showingBackCamera = false
    @State private var backPhoto: PhotosPickerItem?
    @State private var confirmDelete = false
    @State private var viewerFile: String?

    var body: some View {
        List {
            header
            images
            if !person.verified && !person.issues.isEmpty && person.status == .registered {
                Section {
                    ForEach(person.issues, id: \.self) { issue in
                        Label(issue.message, systemImage: issue.severity == .error ? "exclamationmark.octagon" : "exclamationmark.triangle")
                            .font(.footnote)
                            .foregroundStyle(issue.severity == .error ? .red : .orange)
                    }
                    Button("内容を確認済みにする") { person.verified = true; try? context.save() }
                } header: { Text("確認をおすすめする項目") }
            }
            contactSection
            Section("会社") {
                if let company = person.company {
                    NavigationLink { CompanyDetailView(company: company) } label: {
                        LabeledContent("会社", value: company.name)
                    }
                    LabeledContent("業種", value: company.industry?.name ?? "未設定")
                }
                if !person.companyKana.isEmpty { LabeledContent("会社名ふりがな", value: person.companyKana) }
            }
            if !person.memo.isEmpty || !person.tags.isEmpty {
                Section("メモ・タグ") {
                    if !person.memo.isEmpty { Text(person.memo).textSelection(.enabled) }
                    if !person.tags.isEmpty {
                        Text(person.tags.map { "#\($0.name)" }.joined(separator: " ")).foregroundStyle(Theme.navy)
                    }
                }
            }
            if !person.otherInfo.isEmpty {
                Section("その他の記載") {
                    ForEach(person.otherInfo, id: \.self) { Text($0).font(.subheadline).textSelection(.enabled) }
                }
            }
            Section("記録") {
                LabeledContent("登録日", value: person.createdAt.formatted(date: .abbreviated, time: .shortened))
                LabeledContent("更新日", value: person.updatedAt.formatted(date: .abbreviated, time: .shortened))
                NavigationLink("OCR の原文と処理結果") { OCRDetailView(person: person) }
                if !person.history.isEmpty {
                    NavigationLink("修正履歴（\(person.history.count)件）") { HistoryView(person: person) }
                }
            }
        }
        .navigationTitle(person.displayName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("編集") { editing = true } }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button { showingBackCamera = true } label: { Label("裏面を撮影", systemImage: "camera") }
                    PhotosPicker(selection: $backPhoto, matching: .images) { Label("裏面を写真から追加", systemImage: "photo") }
                    Button { pipeline.reprocess(person) } label: { Label("OCR をやり直す", systemImage: "arrow.clockwise") }
                    Divider()
                    Button(role: .destructive) { confirmDelete = true } label: { Label("削除", systemImage: "trash") }
                } label: { Image(systemName: "ellipsis.circle") }
            }
        }
        .sheet(isPresented: $editing) {
            NavigationStack { CardEditView(person: person, mode: .edit) }
        }
        .fullScreenCover(isPresented: $showingBackCamera) {
            ScanView(attachTarget: person.id) { showingBackCamera = false }
        }
        .fullScreenCover(item: Binding(get: { viewerFile.map(IdentifiedString.init) }, set: { viewerFile = $0?.value })) { f in
            ImageViewer(file: f.value) { viewerFile = nil }
        }
        .onChange(of: backPhoto) { _, item in
            guard let item else { return }
            Task {
                if let data = try? await item.loadTransferable(type: Data.self) {
                    pipeline.enqueue(imageData: data, side: .back, attachTo: person.id)
                }
                backPhoto = nil
            }
        }
        .confirmationDialog("この名刺を削除しますか？", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("削除", role: .destructive) {
                DataStore.delete(person, in: context)
                dismiss()
            }
        } message: { Text("画像も削除され、元に戻せません。") }
    }

    private var header: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                if !person.nameKana.isEmpty {
                    Text(person.nameKana).font(.caption).foregroundStyle(.secondary)
                } else if !person.nameKanaEstimate.isEmpty {
                    Text("\(person.nameKanaEstimate)（推定・未確認）").font(.caption).foregroundStyle(.orange)
                }
                Text(person.displayName).font(.title.bold())
                if !person.displayCompany.isEmpty { Text(person.displayCompany).font(.headline).foregroundStyle(Theme.navy) }
                let sub = [person.department, person.title].filter { !$0.isEmpty }.joined(separator: "  ")
                if !sub.isEmpty { Text(sub).font(.subheadline).foregroundStyle(.secondary) }
            }
            .padding(.vertical, 4)
            .textSelection(.enabled)
        }
    }

    private var images: some View {
        Section {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(person.scans.sorted { $0.sideRaw > $1.sideRaw || ($0.sideRaw == $1.sideRaw && $0.createdAt < $1.createdAt) }) { scan in
                        VStack(alignment: .leading, spacing: 4) {
                            CardThumbnail(file: scan.displayFile, maxPixel: 600)
                                .frame(width: 220, height: 134)
                                .onTapGesture { viewerFile = scan.displayFile }
                            Text(scan.side.label + (scan.processed ? "" : "（処理中）")).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(.vertical, 4)
            }
        }
    }

    @ViewBuilder
    private var contactSection: some View {
        Section("連絡先") {
            ForEach(person.mobiles, id: \.self) { p in actionRow("携帯電話", p, icon: "iphone", url: telURL(p)) }
            ForEach(person.phones, id: \.self) { p in actionRow("固定電話", p, icon: "phone", url: telURL(p)) }
            ForEach(person.faxes, id: \.self) { p in LabeledContent("FAX", value: p).textSelection(.enabled) }
            ForEach(person.emails, id: \.self) { e in actionRow("メール", e, icon: "envelope", url: URL(string: "mailto:\(e)")) }
            if !person.address.isEmpty || !person.postalCode.isEmpty {
                let full = [person.postalCode.isEmpty ? "" : "〒\(person.postalCode)", person.address].filter { !$0.isEmpty }.joined(separator: " ")
                actionRow("住所", full, icon: "map", url: mapsURL(person.address))
            }
            ForEach(person.websites, id: \.self) { w in actionRow("Web", w, icon: "safari", url: webURL(w)) }
            if person.mobiles.isEmpty && person.phones.isEmpty && person.emails.isEmpty && person.address.isEmpty && person.websites.isEmpty {
                Text("連絡先の記載はありません").foregroundStyle(.secondary)
            }
        }
    }

    private func actionRow(_ label: String, _ value: String, icon: String, url: URL?) -> some View {
        Button {
            if let url { openURL(url) }
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.caption).foregroundStyle(.secondary)
                    Text(value).foregroundStyle(Color.primary).multilineTextAlignment(.leading)
                }
                Spacer()
                Image(systemName: icon).font(.title3).foregroundStyle(Theme.navy).frame(width: 44, height: 44)
            }
        }
        .contextMenu {
            Button { UIPasteboard.general.string = value } label: { Label("コピー", systemImage: "doc.on.doc") }
        }
    }

    private func telURL(_ s: String) -> URL? {
        let n = s.filter { $0.isNumber || $0 == "+" }
        return URL(string: "tel:\(n)")
    }
    private func mapsURL(_ address: String) -> URL? {
        var c = URLComponents(string: "maps://")
        c?.queryItems = [URLQueryItem(name: "q", value: address)]
        return c?.url
    }
    private func webURL(_ s: String) -> URL? {
        URL(string: s.lowercased().hasPrefix("http") ? s : "https://\(s)")
    }
}

struct IdentifiedString: Identifiable { let value: String; var id: String { value } }

/// 縮小画像の非同期表示。
struct CardThumbnail: View {
    let file: String
    var maxPixel: CGFloat = 400
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8).fill(Color(uiColor: .tertiarySystemFill))
            if let image {
                Image(uiImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 8))
            } else {
                Image(systemName: "photo").foregroundStyle(.secondary)
            }
        }
        .task(id: file) {
            let f = file, m = maxPixel
            image = await Task.detached { ImageStore.thumbnail(f, maxPixel: m) }.value
        }
    }
}

/// 画像の全画面表示（ピンチで拡大）。
struct ImageViewer: View {
    let file: String
    var close: () -> Void
    @State private var scale: CGFloat = 1
    @GestureState private var pinch: CGFloat = 1

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            if let img = ImageStore.thumbnail(file, maxPixel: 3000) {
                Image(uiImage: img).resizable().scaledToFit()
                    .scaleEffect(scale * pinch)
                    .gesture(MagnificationGesture().updating($pinch) { v, s, _ in s = v }.onEnded { scale = max(1, min(scale * $0, 5)) })
                    .onTapGesture(count: 2) { withAnimation { scale = scale > 1 ? 1 : 2.5 } }
            }
            Button(action: close) {
                Image(systemName: "xmark.circle.fill").font(.largeTitle).foregroundStyle(.white.opacity(0.85))
            }
            .padding()
        }
    }
}

struct OCRDetailView: View {
    let person: Person
    var body: some View {
        List {
            ForEach(person.scans.sorted { $0.createdAt < $1.createdAt }) { scan in
                Section(scan.side.label) {
                    LabeledContent("OCR 平均信頼度", value: String(format: "%.0f%%", scan.ocrConfidence * 100))
                    if !scan.attemptSummary.isEmpty {
                        VStack(alignment: .leading) {
                            Text("試行した画像補正").font(.caption).foregroundStyle(.secondary)
                            Text(scan.attemptSummary).font(.footnote.monospaced())
                        }
                    }
                    Text(scan.ocrText.isEmpty ? "（文字なし）" : scan.ocrText).font(.footnote).textSelection(.enabled)
                }
            }
            if !person.issues.isEmpty {
                Section("品質チェックの結果") {
                    ForEach(person.issues, id: \.self) { i in
                        Text((i.severity == .error ? "要確認: " : "注意: ") + i.message).font(.footnote)
                    }
                }
            }
        }
        .navigationTitle("OCR 結果")
    }
}

struct HistoryView: View {
    let person: Person
    var body: some View {
        List(person.history.sorted { $0.date > $1.date }) { h in
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(h.field).font(.subheadline.bold())
                    Spacer()
                    Text(h.date.formatted(date: .numeric, time: .shortened)).font(.caption).foregroundStyle(.secondary)
                }
                Text("変更前: \(h.oldValue.isEmpty ? "（空）" : h.oldValue)").font(.caption)
                Text("変更後: \(h.newValue.isEmpty ? "（空）" : h.newValue)").font(.caption)
                Text("操作: \(h.source)").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .navigationTitle("修正履歴")
    }
}
