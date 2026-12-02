import SwiftUI
import SwiftData
import MeishiCore

/// 名刺の編集画面。要確認の名刺の確認・登録にも使う。
struct CardEditView: View {
    enum Mode { case edit, review }

    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Environment(ScanPipeline.self) private var pipeline
    let person: Person
    let mode: Mode

    @State private var draft = ParsedCard()
    @State private var memo = ""
    @State private var selectedTags: Set<UUID> = []
    @State private var newTag = ""
    @State private var confirmDelete = false
    @State private var viewerFile: String?
    @Query(sort: \Tag.name) private var allTags: [Tag]

    var body: some View {
        Form {
            if mode == .review { reviewHeader }
            Section("氏名") {
                TextField("氏名", text: $draft.name)
                HStack {
                    TextField("ふりがな", text: $draft.nameKana)
                    if draft.nameKana.isEmpty, !person.nameKanaEstimate.isEmpty {
                        Button("推定: \(person.nameKanaEstimate)") { draft.nameKana = person.nameKanaEstimate }
                            .font(.caption).buttonStyle(.bordered)
                    }
                }
                if draft.nameKana.isEmpty {
                    Text("ふりがなを入力すると五十音順に正しく並びます").font(.caption).foregroundStyle(.secondary)
                }
            }
            Section("会社") {
                TextField("会社名", text: $draft.company)
                TextField("会社名ふりがな", text: $draft.companyKana)
                TextField("部署", text: $draft.department)
                TextField("役職", text: $draft.title)
            }
            Section("住所") {
                TextField("郵便番号（123-4567）", text: $draft.postalCode).keyboardType(.numbersAndPunctuation)
                TextField("住所", text: $draft.address, axis: .vertical)
            }
            ListEditor(title: "携帯電話", values: $draft.mobiles, keyboard: .phonePad)
            ListEditor(title: "固定電話", values: $draft.phones, keyboard: .phonePad)
            ListEditor(title: "FAX", values: $draft.faxes, keyboard: .phonePad)
            ListEditor(title: "メール", values: $draft.emails, keyboard: .emailAddress)
            ListEditor(title: "Webサイト", values: $draft.websites, keyboard: .URL)
            ListEditor(title: "その他の記載", values: $draft.others, keyboard: .default)
            Section("メモ") {
                TextField("メモ（交換した場所・話した内容など）", text: $memo, axis: .vertical).lineLimit(3...8)
            }
            Section("タグ") {
                ForEach(allTags) { t in
                    Button {
                        if selectedTags.contains(t.id) { selectedTags.remove(t.id) } else { selectedTags.insert(t.id) }
                    } label: {
                        HStack {
                            Text("#\(t.name)").foregroundStyle(Color.primary)
                            Spacer()
                            if selectedTags.contains(t.id) { Image(systemName: "checkmark").foregroundStyle(Theme.navy) }
                        }
                    }
                }
                HStack {
                    TextField("新しいタグ", text: $newTag)
                    Button("追加") { addTag() }.disabled(newTag.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            if mode == .review {
                Section {
                    Button("削除", role: .destructive) { confirmDelete = true }
                }
            }
        }
        .navigationTitle(mode == .review ? "確認して登録" : "編集")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("キャンセル") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button(mode == .review ? "登録" : "保存") { save() }.bold()
            }
        }
        .onAppear(perform: load)
        .confirmationDialog("この名刺を削除しますか？", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("削除", role: .destructive) { DataStore.delete(person, in: context); dismiss() }
        }
        .fullScreenCover(item: Binding(get: { viewerFile.map(IdentifiedString.init) }, set: { viewerFile = $0?.value })) { f in
            ImageViewer(file: f.value) { viewerFile = nil }
        }
    }

    @ViewBuilder
    private var reviewHeader: some View {
        Section {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                    ForEach(person.scans.sorted { $0.sideRaw > $1.sideRaw }) { s in
                        CardThumbnail(file: s.displayFile, maxPixel: 700)
                            .frame(width: 260, height: 160)
                            .onTapGesture { viewerFile = s.displayFile }
                    }
                }
            }
            ForEach(person.issues, id: \.self) { issue in
                Label(issue.message, systemImage: issue.severity == .error ? "exclamationmark.octagon" : "exclamationmark.triangle")
                    .font(.footnote)
                    .foregroundStyle(issue.severity == .error ? .red : .orange)
            }
            Button { pipeline.reprocess(person); dismiss() } label: { Label("OCR をやり直す", systemImage: "arrow.clockwise") }
        }
        if !person.duplicateCandidateIDs.isEmpty {
            DuplicateResolutionSection(person: person, draft: draft, memo: memo) { dismiss() }
        }
    }

    private func load() {
        draft = person.asParsedCard
        memo = person.memo
        selectedTags = Set(person.tags.map(\.id))
    }

    private func addTag() {
        let name = newTag.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        if let existing = allTags.first(where: { $0.name == name }) {
            selectedTags.insert(existing.id)
        } else {
            let t = Tag(name: name)
            context.insert(t)
            selectedTags.insert(t.id)
        }
        newTag = ""
    }

    private func save() {
        person.update(from: draft, source: mode == .review ? "確認" : "編集")
        if person.memo != memo {
            person.history.append(EditRecord(field: "メモ", oldValue: person.memo, newValue: memo, source: "編集"))
            person.memo = memo
        }
        person.tags = allTags.filter { selectedTags.contains($0.id) }
        if mode == .review {
            person.status = .registered
            person.duplicateCandidateIDs = []
        }
        person.verified = true
        DataStore.relinkCompany(for: person, in: context)
        person.refreshDerived()
        try? context.save()
        dismiss()
    }
}

/// 複数値の項目（電話・メールなど）の編集。
struct ListEditor: View {
    let title: String
    @Binding var values: [String]
    var keyboard: UIKeyboardType

    var body: some View {
        Section(title) {
            ForEach(values.indices, id: \.self) { i in
                TextField(title, text: Binding(get: { values.indices.contains(i) ? values[i] : "" },
                                               set: { if values.indices.contains(i) { values[i] = $0 } }))
                    .keyboardType(keyboard)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
            .onDelete { values.remove(atOffsets: $0) }
            Button { values.append("") } label: { Label("\(title)を追加", systemImage: "plus.circle") }
        }
    }
}
