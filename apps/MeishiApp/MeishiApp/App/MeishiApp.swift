import SwiftUI
import SwiftData

@main
struct MeishiApp: App {
    private let container: ModelContainer?
    private let loadError: String?
    @State private var pipeline = ScanPipeline()
    @State private var appState = AppState()

    init() {
        AppSettings.registerDefaults()
        do {
            container = try DataStore.makeContainer()
            loadError = nil
        } catch {
            container = nil
            loadError = error.localizedDescription
        }
        ImageStore.setExcludedFromDeviceBackup(UserDefaults.standard.bool(forKey: AppSettings.Key.excludeFromDeviceBackup))
    }

    var body: some Scene {
        WindowGroup {
            if let container {
                RootView()
                    .environment(pipeline)
                    .environment(appState)
                    .modelContainer(container)
                    .tint(Theme.navy)
            } else {
                ContentUnavailableView("データベースを開けませんでした",
                                       systemImage: "exclamationmark.triangle",
                                       description: Text(loadError ?? ""))
            }
        }
    }
}

enum AppTab: Hashable {
    case home, list, scan, companies, settings
}

@MainActor
@Observable
final class AppState {
    var tab: AppTab = .home
    var isUnlocked = false
    /// 一覧画面に適用する会社絞り込み（会社画面から遷移するとき）
    var listCompanyFilter: UUID?
}

enum Theme {
    static let navy = Color(red: 0.11, green: 0.20, blue: 0.38)
    static let gray = Color(red: 0.42, green: 0.45, blue: 0.50)
    static let background = Color(uiColor: .systemGroupedBackground)
}
