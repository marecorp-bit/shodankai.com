import SwiftUI
import SwiftData

struct HomeView: View {
    @Environment(AppState.self) private var appState
    @Environment(ScanPipeline.self) private var pipeline
    @Query(filter: #Predicate<Person> { $0.statusRaw == "registered" }) private var registered: [Person]
    @Query(filter: #Predicate<Person> { $0.statusRaw == "needsReview" || $0.statusRaw == "failed" }) private var review: [Person]
    @Query private var companies: [Company]
    @Query(filter: #Predicate<Person> { $0.statusRaw == "registered" }, sort: \Person.createdAt, order: .reverse)
    private var recent: [Person]

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 12) {
                        StatTile(title: "登録済み名刺", value: registered.count, icon: "person.text.rectangle")
                        StatTile(title: "会社", value: companies.filter { !$0.registeredPeople.isEmpty }.count, icon: "building.2")
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }

                Section {
                    Button {
                        appState.tab = .scan
                    } label: {
                        Label("スキャンを開始", systemImage: "camera.viewfinder")
                            .font(.title3.bold())
                            .frame(maxWidth: .infinity, minHeight: 56)
                    }
                    .buttonStyle(.borderedProminent)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }

                Section {
                    NavigationLink {
                        ReviewListView()
                    } label: {
                        HStack {
                            Label("要確認", systemImage: "exclamationmark.circle")
                                .foregroundStyle(review.isEmpty ? Color.primary : Color.orange)
                            Spacer()
                            Text("\(review.count)件").foregroundStyle(.secondary)
                        }
                    }
                    if pipeline.processingCount > 0 {
                        HStack {
                            ProgressView()
                            Text("OCR 処理中 \(pipeline.processingCount)件").padding(.leading, 6)
                        }
                    }
                }

                Section("最近追加した名刺") {
                    if recent.isEmpty {
                        Text("まだ名刺がありません。スキャンから登録できます。")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(recent.prefix(10)) { p in
                        NavigationLink { CardDetailView(person: p) } label: { PersonRow(person: p) }
                    }
                }
            }
            .navigationTitle("名刺帳")
        }
    }
}

struct StatTile: View {
    var title: String
    var value: Int
    var icon: String
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(title, systemImage: icon).font(.footnote).foregroundStyle(.secondary)
            Text("\(value)").font(.system(size: 34, weight: .bold, design: .rounded)).foregroundStyle(Theme.navy)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
    }
}
