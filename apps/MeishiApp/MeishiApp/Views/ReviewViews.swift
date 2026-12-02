import SwiftUI
import SwiftData
import MeishiCore

/// 要確認リスト（分類の問題・重複の可能性・読み取り失敗）。
struct ReviewListView: View {
    @Query(filter: #Predicate<Person> { $0.statusRaw == "needsReview" || $0.statusRaw == "failed" || $0.statusRaw == "processing" },
           sort: \Person.createdAt, order: .reverse)
    private var people: [Person]
    @State private var editing: Person?

    var body: some View {
        List {
            ForEach(people) { p in
                Button { if p.status != .processing { editing = p } } label: {
                    HStack(spacing: 12) {
                        CardThumbnail(file: p.frontScan?.displayFile ?? "", maxPixel: 240)
                            .frame(width: 96, height: 58)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(p.name.isEmpty ? "（氏名未確定）" : p.name).font(.body.weight(.semibold)).foregroundStyle(Color.primary)
                            if !p.companyName.isEmpty { Text(p.companyName).font(.caption).foregroundStyle(Theme.navy) }
                            Text(p.status == .processing ? "処理中…" : (p.issues.first(where: { $0.severity == .error })?.message ?? p.status.label))
                                .font(.caption)
                                .foregroundStyle(p.status == .failed ? .red : .orange)
                                .lineLimit(2)
                        }
                    }
                }
            }
        }
        .overlay {
            if people.isEmpty {
                ContentUnavailableView("要確認の名刺はありません", systemImage: "checkmark.circle")
            }
        }
        .navigationTitle("要確認（\(people.count)）")
        .sheet(item: $editing) { p in
            NavigationStack { CardEditView(person: p, mode: .review) }
        }
    }
}

/// 重複の可能性がある場合の選択肢。
struct DuplicateResolutionSection: View {
    @Environment(\.modelContext) private var context
    let person: Person
    let draft: ParsedCard
    let memo: String
    var done: () -> Void
    @State private var candidates: [Person] = []

    var body: some View {
        Section {
            ForEach(candidates) { existing in
                VStack(alignment: .leading, spacing: 8) {
                    Text("既存: \(existing.displayName)").font(.subheadline.bold())
                    Text([existing.displayCompany, existing.department, existing.title].filter { !$0.isEmpty }.joined(separator: " "))
                        .font(.caption).foregroundStyle(.secondary)
                    let match = DuplicateDetector.findMatches(for: fingerprint, in: [existing.fingerprint]).first
                    if let match {
                        Text(match.reasons.joined(separator: "・")).font(.caption).foregroundStyle(.orange)
                    }
                    HStack {
                        Button("既存データを更新") { resolve(.update, existing) }.buttonStyle(.borderedProminent)
                        Button("情報を追加") { resolve(.append, existing) }.buttonStyle(.bordered)
                    }
                    .font(.footnote)
                }
                .padding(.vertical, 4)
            }
            Button("別人として登録") { resolve(.separate, nil) }
        } header: {
            Text("同一人物の可能性があります")
        } footer: {
            Text("「更新」は新しい名刺の内容で既存データを置き換えます（変更前の値は修正履歴に残ります）。転職・異動の場合はこちらを選びます。「情報を追加」は既存の値を残し、空欄と追加の連絡先だけを補います。")
        }
        .onAppear {
            candidates = person.duplicateCandidateIDs.compactMap { DataStore.person(id: $0, in: context) }
        }
    }

    private var fingerprint: ContactFingerprint {
        ContactFingerprint(id: person.id, name: draft.name, company: draft.company, phones: draft.phones, mobiles: draft.mobiles, emails: draft.emails)
    }

    enum Action { case update, append, separate }

    private func resolve(_ action: Action, _ existing: Person?) {
        switch action {
        case .separate:
            person.update(from: draft, source: "確認")
            person.memo = memo
            person.status = .registered
            person.duplicateCandidateIDs = []
            person.verified = true
            DataStore.relinkCompany(for: person, in: context)
            person.refreshDerived()
        case .update, .append:
            guard let existing else { return }
            var newCard = draft
            if action == .update {
                // 新しい名刺の値を優先。空欄の項目は既存の値を残す。
                let old = existing.asParsedCard
                if newCard.nameKana.isEmpty { newCard.nameKana = old.nameKana }
                if newCard.companyKana.isEmpty && newCard.company == old.company { newCard.companyKana = old.companyKana }
                if !old.company.isEmpty, CompanyMatcher.looseKey(old.company) != CompanyMatcher.looseKey(newCard.company) {
                    let note = "旧所属: \(old.company) \(old.department) \(old.title)（\(Date().formatted(date: .numeric, time: .omitted))まで）"
                    existing.memo = existing.memo.isEmpty ? note : existing.memo + "\n" + note
                }
                existing.update(from: newCard, source: "名刺で更新")
            } else {
                var merged = existing.asParsedCard
                merged.merge(newCard)
                existing.update(from: merged, source: "情報を追加")
            }
            if !memo.isEmpty { existing.memo = existing.memo.isEmpty ? memo : existing.memo + "\n" + memo }
            // 画像（表・裏）を既存の人物へ移す
            for s in person.scans { s.person = existing }
            for t in person.tags where !existing.tags.contains(where: { $0.id == t.id }) { existing.tags.append(t) }
            existing.verified = true
            DataStore.relinkCompany(for: existing, in: context)
            existing.refreshDerived()
            let oldCompany = person.company
            person.scans = []
            context.delete(person)
            if let oldCompany, oldCompany.people.allSatisfy({ $0.id == person.id }) { context.delete(oldCompany) }
        }
        try? context.save()
        done()
    }
}
