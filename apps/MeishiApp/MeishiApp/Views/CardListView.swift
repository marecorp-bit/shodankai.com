import SwiftUI
import SwiftData
import MeishiCore

/// 名刺一覧（五十音順の電話帳）。
struct CardListView: View {
    @Environment(AppState.self) private var appState
    @Query(filter: #Predicate<Person> { $0.statusRaw == "registered" }, sort: \Person.sortKey)
    private var people: [Person]
    @Query(sort: \Company.name) private var companies: [Company]
    @Query(sort: \Industry.sortOrder) private var industries: [Industry]
    @Query(sort: \Tag.name) private var tags: [Tag]

    @State private var query = ""
    @State private var companyFilter: UUID?
    @State private var industryFilter: UUID?
    @State private var tagFilter: UUID?

    private var filtered: [Person] {
        people.filter { p in
            (companyFilter == nil || p.company?.id == companyFilter)
                && (industryFilter == nil || p.company?.industry?.id == industryFilter)
                && (tagFilter == nil || p.tags.contains { $0.id == tagFilter })
                && p.matches(query: query)
        }
    }

    struct PersonSection: Identifiable {
        let title: String
        let people: [Person]
        var id: String { title }
    }

    private var sections: [PersonSection] {
        let groups = Dictionary(grouping: filtered, by: { $0.section })
        return Kana.allSections.compactMap { s in
            guard let ps = groups[s], !ps.isEmpty else { return nil }
            return PersonSection(title: s, people: ps)
        }
    }

    private var isFiltering: Bool { companyFilter != nil || industryFilter != nil || tagFilter != nil }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List {
                    if isFiltering { activeFilters }
                    ForEach(sections) { section in
                        Section {
                            ForEach(section.people) { p in
                                NavigationLink { CardDetailView(person: p) } label: { PersonRow(person: p) }
                                    .id(p.id)
                            }
                        } header: {
                            Text(section.title).font(.headline).foregroundStyle(Theme.navy)
                        }
                    }
                }
                .listStyle(.plain)
                .contentMargins(.trailing, 22, for: .scrollContent)
                .overlay(alignment: .trailing) {
                    if query.isEmpty && !sections.isEmpty {
                        GojuonIndexBar(available: Set(sections.map(\.title))) { title in
                            if let first = sections.first(where: { $0.title == title })?.people.first {
                                proxy.scrollTo(first.id, anchor: .top)
                            }
                        }
                    }
                }
                .overlay {
                    if filtered.isEmpty {
                        ContentUnavailableView(people.isEmpty ? "名刺がありません" : "該当する名刺がありません",
                                               systemImage: "person.text.rectangle",
                                               description: Text(people.isEmpty ? "スキャンタブから名刺を登録できます" : "検索条件を変更してください"))
                    }
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "氏名・会社・電話番号・住所など")
            .navigationTitle("名刺一覧")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { filterMenu }
            .onAppear {
                if let c = appState.listCompanyFilter { companyFilter = c; appState.listCompanyFilter = nil }
            }
        }
    }

    private var activeFilters: some View {
        HStack {
            Image(systemName: "line.3.horizontal.decrease.circle.fill").foregroundStyle(Theme.navy)
            Text([companies.first { $0.id == companyFilter }?.name,
                  industries.first { $0.id == industryFilter }?.name,
                  tags.first { $0.id == tagFilter }.map { "#\($0.name)" }].compactMap { $0 }.joined(separator: " / "))
                .font(.footnote)
            Spacer()
            Button("解除") { companyFilter = nil; industryFilter = nil; tagFilter = nil }.font(.footnote)
        }
    }

    private var filterMenu: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Picker("会社", selection: $companyFilter) {
                    Text("すべての会社").tag(UUID?.none)
                    ForEach(companies.filter { !$0.registeredPeople.isEmpty }) { c in Text(c.name).tag(UUID?.some(c.id)) }
                }
                .pickerStyle(.menu)
                Picker("業種", selection: $industryFilter) {
                    Text("すべての業種").tag(UUID?.none)
                    ForEach(industries) { i in Text(i.name).tag(UUID?.some(i.id)) }
                }
                .pickerStyle(.menu)
                Picker("タグ", selection: $tagFilter) {
                    Text("すべてのタグ").tag(UUID?.none)
                    ForEach(tags) { t in Text(t.name).tag(UUID?.some(t.id)) }
                }
                .pickerStyle(.menu)
            } label: {
                Image(systemName: isFiltering ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
            }
            .accessibilityLabel("絞り込み")
        }
    }
}

/// 一覧の 1 行。
struct PersonRow: View {
    let person: Person
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(person.displayName).font(.body.weight(.semibold))
                if !person.title.isEmpty {
                    Text(person.title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                if person.issues.contains(where: { $0.severity == .warning }) && !person.verified {
                    Image(systemName: "exclamationmark.triangle.fill").font(.caption2).foregroundStyle(.orange)
                        .accessibilityLabel("確認推奨の項目あり")
                }
            }
            if !person.displayCompany.isEmpty || !person.department.isEmpty {
                Text([person.displayCompany, person.department].filter { !$0.isEmpty }.joined(separator: "  "))
                    .font(.subheadline).foregroundStyle(Theme.navy).lineLimit(1)
            }
            let contact = [person.primaryPhone, person.emails.first].compactMap { $0 }
            if !contact.isEmpty {
                Text(contact.joined(separator: "  ·  ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .padding(.vertical, 2)
    }
}

/// 右端の五十音インデックス。タップ・なぞりで移動する。
struct GojuonIndexBar: View {
    var available: Set<String>
    var onSelect: (String) -> Void
    @State private var current: String?

    var body: some View {
        GeometryReader { geo in
            let items = Kana.allSections
            let itemHeight = min(geo.size.height / CGFloat(items.count), 30)
            VStack(spacing: 0) {
                ForEach(items, id: \.self) { s in
                    Text(s)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(available.contains(s) ? Theme.navy : Color.gray.opacity(0.4))
                        .frame(width: 22, height: itemHeight)
                        .background(current == s ? Theme.navy.opacity(0.15) : .clear, in: Circle())
                }
            }
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { v in
                        let total = itemHeight * CGFloat(items.count)
                        let top = (geo.size.height - total) / 2
                        let idx = Int((v.location.y - top) / itemHeight)
                        guard items.indices.contains(idx) else { return }
                        let s = items[idx]
                        if s != current, available.contains(s) {
                            current = s
                            UISelectionFeedbackGenerator().selectionChanged()
                            onSelect(s)
                        }
                    }
                    .onEnded { _ in current = nil }
            )
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("五十音インデックス")
        }
        .frame(width: 24)
        .padding(.vertical, 8)
    }
}
