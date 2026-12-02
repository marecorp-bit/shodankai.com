import Foundation
import SwiftUI
import AVFoundation
import AudioToolbox
import Observation
import MeishiCore

/// スキャン画面の状態。カメラからのフレーム解析結果を受け取り、撮影して処理キューへ渡す。
@MainActor
@Observable
final class ScanViewModel {
    @ObservationIgnored let camera = CameraService()
    var guidance: AutoCaptureEngine.Guidance = .searching
    var quad: Quad?
    var imageSize: CGSize = CGSize(width: 3, height: 4)
    var isPaused = false
    var torchOn = false
    var flash = false
    var errorMessage: String?
    var isReady = false
    /// 表裏モードで次に撮るのが裏面か
    var expectingBack = false
    @ObservationIgnored private var lastFrontPersonID: UUID?
    @ObservationIgnored private var lastHash: UInt64?
    @ObservationIgnored private var lastUIUpdate: TimeInterval = 0

    @ObservationIgnored weak var pipeline: ScanPipeline?
    /// 単発モード：指定人物の裏面を 1 枚だけ撮る
    @ObservationIgnored var attachTarget: UUID?
    @ObservationIgnored var onSingleCaptureDone: (() -> Void)?

    func start(autoCapture: Bool) async {
        camera.onFrame = { [weak self] update in
            Task { @MainActor in self?.handle(update) }
        }
        do {
            try await camera.configure()
            camera.setAutoCapture(autoCapture)
            camera.start()
            isReady = true
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func stop() {
        camera.stop()
        if torchOn { camera.setTorch(false); torchOn = false }
    }

    func togglePause() {
        isPaused.toggle()
        camera.setPaused(isPaused)
        if isPaused { guidance = .paused }
    }

    func toggleTorch() {
        torchOn.toggle()
        camera.setTorch(torchOn)
    }

    private func handle(_ update: CameraService.FrameUpdate) {
        lastHash = update.hash
        if update.shouldCapture {
            Task { await capture(hash: update.hash, manual: false) }
        }
        // UI 更新は 1 秒あたり 15 回程度に抑える
        let now = CACurrentMediaTime()
        guard now - lastUIUpdate > 0.066 || update.shouldCapture else { return }
        lastUIUpdate = now
        quad = update.quad
        imageSize = update.imageSize
        if !isPaused { guidance = update.guidance }
    }

    func manualCapture() {
        Task { await capture(hash: lastHash, manual: true) }
    }

    private func capture(hash: UInt64?, manual: Bool) async {
        guard let pipeline else { return }
        do {
            let data = try await camera.capturePhoto()
            camera.markCaptured(hash: hash)
            feedback()
            if let target = attachTarget {
                pipeline.enqueue(imageData: data, side: .back, attachTo: target)
                onSingleCaptureDone?()
                return
            }
            let pairMode = UserDefaults.standard.bool(forKey: AppSettings.Key.pairMode)
            if pairMode && expectingBack, let front = lastFrontPersonID {
                pipeline.enqueue(imageData: data, side: .back, attachTo: front)
                expectingBack = false
            } else {
                lastFrontPersonID = pipeline.enqueue(imageData: data, side: .front)
                expectingBack = pairMode
            }
        } catch {
            camera.markCaptureFailed()
            errorMessage = error.localizedDescription
        }
    }

    /// 表裏モードで裏面を撮らずに次の名刺へ進む。
    func skipBack() { expectingBack = false }

    private func feedback() {
        withAnimation(.easeOut(duration: 0.1)) { flash = true }
        Task { try? await Task.sleep(for: .milliseconds(120)); withAnimation(.easeIn(duration: 0.2)) { flash = false } }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        if UserDefaults.standard.bool(forKey: AppSettings.Key.captureSound) {
            AudioServicesPlaySystemSound(1108) // シャッター音
        }
    }
}
