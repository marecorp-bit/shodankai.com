import SwiftUI
import SwiftData
import LocalAuthentication

struct RootView: View {
    @Environment(\.modelContext) private var context
    @Environment(\.scenePhase) private var scenePhase
    @Environment(ScanPipeline.self) private var pipeline
    @Environment(AppState.self) private var appState
    @AppStorage(AppSettings.Key.appLock) private var appLock = false
    @AppStorage(AppSettings.Key.hideInAppSwitcher) private var hideInAppSwitcher = true

    var body: some View {
        @Bindable var appState = appState
        TabView(selection: $appState.tab) {
            HomeView()
                .tabItem { Label("ホーム", systemImage: "house") }
                .tag(AppTab.home)
            CardListView()
                .tabItem { Label("名刺一覧", systemImage: "person.text.rectangle") }
                .tag(AppTab.list)
            ScanTab()
                .tabItem { Label("スキャン", systemImage: "camera.viewfinder") }
                .tag(AppTab.scan)
            CompanyListView()
                .tabItem { Label("会社一覧", systemImage: "building.2") }
                .tag(AppTab.companies)
            SettingsView()
                .tabItem { Label("設定", systemImage: "gearshape") }
                .tag(AppTab.settings)
        }
        .overlay {
            if appLock && !appState.isUnlocked {
                LockView { authenticate() }
            } else if hideInAppSwitcher && scenePhase != .active {
                // アプリ切り替え画面に個人情報を表示しない
                Rectangle().fill(.regularMaterial).ignoresSafeArea()
                    .overlay(Image(systemName: "lock.fill").font(.largeTitle).foregroundStyle(.secondary))
            }
        }
        .onAppear {
            DataStore.seedIfNeeded(context)
            pipeline.attach(context)
            if appLock { authenticate() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background && appLock { appState.isUnlocked = false }
            if phase == .active && appLock && !appState.isUnlocked { authenticate() }
        }
    }

    private func authenticate() {
        let ctx = LAContext()
        var error: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            // 端末にパスコードが無い場合はロックできない
            appState.isUnlocked = true
            return
        }
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "名刺データを表示するために認証します") { ok, _ in
            Task { @MainActor in if ok { appState.isUnlocked = true } }
        }
    }
}

private struct LockView: View {
    var unlock: () -> Void
    var body: some View {
        ZStack {
            Color(uiColor: .systemBackground).ignoresSafeArea()
            VStack(spacing: 20) {
                Image(systemName: "lock.shield").font(.system(size: 56)).foregroundStyle(Theme.navy)
                Text("名刺帳はロックされています").font(.headline)
                Button("ロックを解除", action: unlock)
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
            }
        }
    }
}

/// スキャンタブ：表示中のみカメラを起動する。
private struct ScanTab: View {
    @Environment(AppState.self) private var appState
    var body: some View {
        if appState.tab == .scan {
            ScanView()
        } else {
            Color.black
        }
    }
}
