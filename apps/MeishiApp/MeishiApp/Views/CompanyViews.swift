import SwiftUI
import SwiftData
import MeishiCore

/// 会社一覧。
struct CompanyListView: View {
    @Query private var companies: [Company]
    @Query(sort: \Industry.sortOrder) private var industries: [Industry]
    @State private var query = ""
    @State private var industryFilter: UUID?

    private var visible: [Company] {
        companies
            .filter { !$0.registeredPeople.isEmpty }
            .filter { industryFilter == nil || $0.industry?.id == industryFilter }
            .filter { c in
                let q = query.trimmingCharacters(in: .whitespaces).lowercased()
                guard !q.isEmpty else { return true }
                return c.name.lowercased().contains(q) || c.nameKana.contains(Kana.toHiragana(q))
                    || (c.industry?.name.contains(q) ?? false)
            }
            .sorted { $0.sortKey < $1.sortKey }
    }

    var body: some View {
        NavigationStack {
            List(visible) { c in
                NavigationLink { CompanyDetailView(company: c) } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(c.name).font(.body.weight(.semibold))
                            Text(c.industry?.name ?? "業種未設定").font(.caption)
                                .foregroundStyle(c.industry == nil ? .secondary : Theme.navy)
                        }
                        Spacer()
                        Text("\(c.registeredPeople.count)名").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            }
            .listStyle(.plain)
            .overlay {
                if visible.isEmpty { ContentUnavailableView("会社がありません", systemImage: "building.2") }
            }
            .searchable(text: $query, prompt: "会社名・業種")
            .navigationTitle("会社一覧")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    NavigationLink { CompanyMergeView() } label: { Label("表記揺れ", systemImage: "arrow.triangle.merge") }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Picker("業種", selection: $industryFilter) {
                            Text("すべての業種").tag(UUID?.none)
                            ForEach(industries) { i in Text(i.name).tag(UUID?.some(i.id)) }
                        }
                    } label: {
                        Image(systemName: industryFilter == nil ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    }
                }
            }
        }
    }
}

/// 会社の詳細：業種の設定と所属人物。
struct CompanyDetailView: View {
    @Environment(\.modelContext) private var context
    @Bindable var company: Company
    @Query(sort: \Industry.sortOrder) private var industries: [Industry]

    var body: some View {
        List {
            Section("会社情報") {
                TextField("会社名", text: $company.name)
                    .onSubmit { renamed() }
                TextField("ふりがな", text: $company.nameKana)
                Picker("業種", selection: Binding(get: { company.industry?.id }, set: { id in
                    company.industry = industries.first { $0.id == id }
                    for p in company.people { p.refreshDerived() }
                    try? context.save()
                })) {
                    Text("未設定").tag(UUID?.none)
                    ForEach(industries) { i in Text(i.name).tag(UUID?.some(i.id)) }
                }
                TextField("メモ", text: $company.memo, axis: .vertical)
            }
            Section("所属（\(company.registeredPeople.count)名）") {
                ForEach(company.registeredPeople.sorted { $0.sortKey < $1.sortKey }) { p in
                    NavigationLink { CardDetailView(person: p) } label: { PersonRow(person: p) }
                }
            }
            if company.people.count > company.registeredPeople.count {
                Section { Text("要確認の名刺が \(company.people.count - company.registeredPeople.count) 件あります").font(.footnote).foregroundStyle(.orange) }
            }
        }
        .navigationTitle(company.name)
        .navigationBarTitleDisplayMode(.inline)
        .onDisappear { renamed() }
    }

    private func renamed() {
        let key = CompanyMatcher.exactKey(company.name)
        if key != company.exactKey {
            if !company.aliasKeys.contains(company.exactKey) { company.aliasKeys.append(company.exactKey) }
            company.exactKey = key
        }
        for p in company.people { p.refreshDerived() }
        try? context.save()
    }
}

/// 会社名の表記揺れ候補を提示し、利用者の判断で統合する（自動では統合しない）。
struct CompanyMergeView: View {
    @Environment(\.modelContext) private var context
    @Query private var companies: [Company]
    @State private var dismissedGroups: Set<Set<UUID>> = []

    private var groups: [CompanyMatcher.Candidate] {
        CompanyMatcher.findVariantGroups(companies.map { ($0.id, $0.name) })
            .filter { !dismissedGroups.contains(Set($0.ids)) }
    }

    var body: some View {
        List {
            if groups.isEmpty {
                ContentUnavailableView("表記揺れの候補はありません", systemImage: "checkmark.circle")
            }
            ForEach(groups, id: \.self) { g in
                let members = g.ids.compactMap { id in companies.first { $0.id == id } }
                Section {
                    ForEach(members) { c in
                        HStack {
                            VStack(alignment: .leading) {
                                Text(c.name)
                                Text("\(c.people.count)名").font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("この名称に統合") { merge(members, into: c) }
                                .buttonStyle(.bordered).font(.caption)
                        }
                    }
                    Button("別の会社として扱う") { dismissedGroups.insert(Set(g.ids)) }
                        .font(.footnote)
                } header: {
                    Text(g.reason)
                }
            }
        }
        .navigationTitle("表記揺れの確認")
    }

    private func merge(_ members: [Company], into target: Company) {
        for c in members where c.id != target.id {
            for p in c.people { p.company = target }
            target.aliasKeys.append(contentsOf: [c.exactKey] + c.aliasKeys)
            if target.industry == nil { target.industry = c.industry }
            if target.nameKana.isEmpty { target.nameKana = c.nameKana }
            c.people = []
            context.delete(c)
        }
        for p in target.people { p.refreshDerived() }
        try? context.save()
    }
}
