import SwiftUI
import PhotosUI
import MeishiCore

/// スキャン画面：名刺をかざすだけで撮影・OCR・登録が連続で進む。
struct ScanView: View {
    @Environment(ScanPipeline.self) private var pipeline
    @Environment(\.scenePhase) private var scenePhase
    @State private var model = ScanViewModel()
    @AppStorage(AppSettings.Key.autoCapture) private var autoCapture = true
    @AppStorage(AppSettings.Key.pairMode) private var pairMode = false
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var importing = false

    /// 裏面追加などの単発撮影用
    var attachTarget: UUID? = nil
    var onDone: (() -> Void)? = nil

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if model.isReady {
                CameraPreview(session: model.camera.session).ignoresSafeArea()
                CardOverlay(quad: model.quad, imageSize: model.imageSize, active: model.guidance == .capturing || model.guidance == .holdStill)
                    .ignoresSafeArea()
                    .allowsHitTesting(false)
            }
            if model.flash { Color.white.opacity(0.7).ignoresSafeArea().allowsHitTesting(false) }

            VStack(spacing: 0) {
                if attachTarget == nil { statusBar }
                guidanceLabel.padding(.top, 12)
                Spacer()
                if let msg = pipeline.lastResultMessage, attachTarget == nil {
                    Text(msg)
                        .font(.footnote)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(.ultraThinMaterial, in: Capsule())
                        .padding(.bottom, 8)
                }
                controls
            }
            if let err = model.errorMessage {
                VStack(spacing: 12) {
                    Image(systemName: "exclamationmark.triangle").font(.largeTitle)
                    Text(err).multilineTextAlignment(.center)
                    Button("閉じる") { model.errorMessage = nil }.buttonStyle(.borderedProminent)
                }
                .padding(24)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
                .padding()
            }
        }
        .task {
            model.pipeline = pipeline
            model.attachTarget = attachTarget
            model.onSingleCaptureDone = onDone
            await model.start(autoCapture: autoCapture)
        }
        .onDisappear { model.stop() }
        .onChange(of: autoCapture) { _, v in model.camera.setAutoCapture(v) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { model.camera.start() } else { model.camera.stop() }
        }
        .onChange(of: photoItems) { _, items in importPhotos(items) }
        .preferredColorScheme(.dark)
        .statusBarHidden(attachTarget == nil ? false : true)
    }

    // MARK: - 処理状況

    private var statusBar: some View {
        HStack(spacing: 0) {
            counter("撮影", pipeline.counts.captured, .white)
            counter("処理中", pipeline.processingCount, .yellow)
            counter("登録", pipeline.counts.registered, .green)
            counter("要確認", pipeline.counts.needsReview, .orange)
            counter("失敗", pipeline.counts.failed, .red)
        }
        .padding(.vertical, 8)
        .background(.ultraThinMaterial)
    }

    private func counter(_ label: String, _ value: Int, _ color: Color) -> some View {
        VStack(spacing: 2) {
            Text("\(value)").font(.title3.monospacedDigit().bold()).foregroundStyle(color)
            Text(label).font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }

    private var guidanceLabel: some View {
        VStack(spacing: 6) {
            if pairMode && model.expectingBack && attachTarget == nil {
                Label("裏面をかざしてください", systemImage: "rectangle.on.rectangle.angled")
                    .font(.subheadline.bold())
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(Color.accentColor, in: Capsule())
            }
            if attachTarget != nil {
                Text("裏面をかざしてください").font(.subheadline.bold())
            }
            Text(autoCapture || model.isPaused ? model.guidance.rawValue : "シャッターボタンで撮影してください")
                .font(.headline)
                .padding(.horizontal, 16).padding(.vertical, 8)
                .background(.ultraThinMaterial, in: Capsule())
        }
    }

    // MARK: - 操作ボタン

    private var controls: some View {
        VStack(spacing: 14) {
            if attachTarget == nil {
                HStack(spacing: 10) {
                    Toggle(isOn: $autoCapture) { Text("自動撮影").font(.footnote) }
                        .toggleStyle(.button)
                    Toggle(isOn: $pairMode) { Text("表裏モード").font(.footnote) }
                        .toggleStyle(.button)
                        .onChange(of: pairMode) { _, _ in model.skipBack() }
                    if pairMode && model.expectingBack {
                        Button("裏面なし") { model.skipBack() }.font(.footnote).buttonStyle(.bordered)
                    }
                }
                .tint(.white)
            }
            HStack {
                // 一時停止／再開
                Button { model.togglePause() } label: {
                    VStack(spacing: 4) {
                        Image(systemName: model.isPaused ? "play.fill" : "pause.fill").font(.title2)
                        Text(model.isPaused ? "再開" : "一時停止").font(.caption2)
                    }
                    .frame(width: 72, height: 64)
                }
                .accessibilityLabel(model.isPaused ? "再開" : "一時停止")
                Spacer()
                // 手動撮影
                Button { model.manualCapture() } label: {
                    ZStack {
                        Circle().fill(.white).frame(width: 76, height: 76)
                        Circle().stroke(.white, lineWidth: 4).frame(width: 88, height: 88)
                    }
                }
                .accessibilityLabel("手動で撮影")
                Spacer()
                if attachTarget == nil {
                    PhotosPicker(selection: $photoItems, maxSelectionCount: 50, matching: .images) {
                        VStack(spacing: 4) {
                            Image(systemName: importing ? "hourglass" : "photo.on.rectangle").font(.title2)
                            Text("写真から").font(.caption2)
                        }
                        .frame(width: 72, height: 64)
                    }
                } else {
                    Button { onDone?() } label: {
                        VStack(spacing: 4) { Image(systemName: "xmark").font(.title2); Text("閉じる").font(.caption2) }
                            .frame(width: 72, height: 64)
                    }
                }
            }
            .padding(.horizontal, 24)
            if model.camera.hasTorch {
                Button { model.toggleTorch() } label: {
                    Label(model.torchOn ? "ライトを消す" : "ライト", systemImage: model.torchOn ? "flashlight.on.fill" : "flashlight.off.fill")
                        .font(.footnote)
                }
            }
        }
        .foregroundStyle(.white)
        .padding(.bottom, 16)
        .padding(.top, 12)
        .background(LinearGradient(colors: [.clear, .black.opacity(0.6)], startPoint: .top, endPoint: .bottom))
    }

    private func importPhotos(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        importing = true
        Task {
            for item in items {
                if let data = try? await item.loadTransferable(type: Data.self) {
                    pipeline.enqueue(imageData: data, side: .front)
                }
            }
            photoItems = []
            importing = false
        }
    }
}

/// 名刺の検出枠・撮影ガイドの描画。
struct CardOverlay: View {
    var quad: Quad?
    var imageSize: CGSize
    var active: Bool

    var body: some View {
        GeometryReader { geo in
            let size = geo.size
            if let quad {
                // resizeAspectFill の座標変換
                let scale = max(size.width / imageSize.width, size.height / imageSize.height)
                let ox = (size.width - imageSize.width * scale) / 2
                let oy = (size.height - imageSize.height * scale) / 2
                let map: (Quad.Point) -> CGPoint = { p in
                    CGPoint(x: p.x * imageSize.width * scale + ox, y: p.y * imageSize.height * scale + oy)
                }
                Path { path in
                    path.move(to: map(quad.topLeft))
                    path.addLine(to: map(quad.topRight))
                    path.addLine(to: map(quad.bottomRight))
                    path.addLine(to: map(quad.bottomLeft))
                    path.closeSubpath()
                }
                .fill((active ? Color.green : Color.white).opacity(0.18))
                .overlay {
                    Path { path in
                        path.move(to: map(quad.topLeft))
                        path.addLine(to: map(quad.topRight))
                        path.addLine(to: map(quad.bottomRight))
                        path.addLine(to: map(quad.bottomLeft))
                        path.closeSubpath()
                    }
                    .stroke(active ? Color.green : Color.white, lineWidth: 3)
                }
                .animation(.linear(duration: 0.08), value: quad)
            } else {
                // 撮影ガイド（名刺の比率 91:55 の枠）
                let w = size.width * 0.86
                let h = w * 55 / 91
                RoundedRectangle(cornerRadius: 12)
                    .stroke(style: StrokeStyle(lineWidth: 2, dash: [10, 8]))
                    .foregroundStyle(.white.opacity(0.8))
                    .frame(width: w, height: h)
                    .position(x: size.width / 2, y: size.height / 2)
            }
        }
    }
}
