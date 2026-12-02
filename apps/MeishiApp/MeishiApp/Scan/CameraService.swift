import Foundation
import AVFoundation
import UIKit
import MeishiCore

/// カメラの制御（AVFoundation）。映像フレームを解析し、自動撮影の判定を行う。
/// セッション操作は sessionQueue、フレーム解析は videoQueue で行う。
final class CameraService: NSObject, @unchecked Sendable {
    enum CameraError: LocalizedError {
        case unauthorized, noDevice, configurationFailed, captureFailed
        var errorDescription: String? {
            switch self {
            case .unauthorized: return "カメラへのアクセスが許可されていません。設定アプリで許可してください。"
            case .noDevice: return "カメラが見つかりません。"
            case .configurationFailed: return "カメラを起動できませんでした。"
            case .captureFailed: return "撮影に失敗しました。"
            }
        }
    }

    struct FrameUpdate {
        var quad: Quad?
        var imageSize: CGSize
        var guidance: AutoCaptureEngine.Guidance
        var shouldCapture: Bool
        var hash: UInt64?
    }

    let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "meishi.camera.session")
    private let videoQueue = DispatchQueue(label: "meishi.camera.video", qos: .userInitiated)
    private let photoOutput = AVCapturePhotoOutput()
    private let videoOutput = AVCaptureVideoDataOutput()
    private var device: AVCaptureDevice?
    private let analyzer = FrameAnalyzer()
    private var frameCounter = 0
    private var isConfigured = false

    // videoQueue からのみ触る
    private var engine = AutoCaptureEngine(config: {
        var c = AutoCaptureConfig()
        c.minSharpness = 0.12
        return c
    }())
    private var autoCaptureEnabled = true
    private var captureInFlight = false

    /// フレーム解析結果（videoQueue から呼ばれる）
    var onFrame: ((FrameUpdate) -> Void)?

    private var photoContinuations: [Int64: CheckedContinuation<Data, Error>] = [:]
    private let lock = NSLock()

    // MARK: - 構成

    static func requestAccess() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .video)
        default: return false
        }
    }

    func configure() async throws {
        guard await Self.requestAccess() else { throw CameraError.unauthorized }
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            sessionQueue.async {
                do { try self.configureSession(); cont.resume() } catch { cont.resume(throwing: error) }
            }
        }
    }

    private func configureSession() throws {
        guard !isConfigured else { return }
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        session.sessionPreset = .photo

        // 近接撮影に強い仮想デバイス（広角⇔超広角マクロの自動切り替え）を優先
        let discovery = AVCaptureDevice.DiscoverySession(
            deviceTypes: [.builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera, .builtInWideAngleCamera],
            mediaType: .video, position: .back)
        guard let device = discovery.devices.first else { throw CameraError.noDevice }
        self.device = device
        let input = try AVCaptureDeviceInput(device: device)
        guard session.canAddInput(input) else { throw CameraError.configurationFailed }
        session.addInput(input)

        guard session.canAddOutput(photoOutput) else { throw CameraError.configurationFailed }
        session.addOutput(photoOutput)
        photoOutput.maxPhotoQualityPrioritization = .balanced
        if let maxDim = device.activeFormat.supportedMaxPhotoDimensions.last {
            photoOutput.maxPhotoDimensions = maxDim
        }

        videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
        videoOutput.alwaysDiscardsLateVideoFrames = true
        videoOutput.setSampleBufferDelegate(self, queue: videoQueue)
        guard session.canAddOutput(videoOutput) else { throw CameraError.configurationFailed }
        session.addOutput(videoOutput)

        // 縦向き固定
        for connection in [videoOutput.connection(with: .video), photoOutput.connection(with: .video)].compactMap({ $0 }) {
            if connection.isVideoRotationAngleSupported(90) { connection.videoRotationAngle = 90 }
        }

        try device.lockForConfiguration()
        if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
        if device.isAutoFocusRangeRestrictionSupported { device.autoFocusRangeRestriction = .near }
        if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
        if device.isSmoothAutoFocusSupported { device.isSmoothAutoFocusEnabled = false }
        // 仮想デバイスでは「1x（広角）」から開始し、近接時は自動でマクロに切り替える
        if let wide = device.virtualDeviceSwitchOverVideoZoomFactors.first, device.deviceType == .builtInTripleCamera || device.deviceType == .builtInDualWideCamera {
            device.videoZoomFactor = CGFloat(truncating: wide)
        }
        device.unlockForConfiguration()
        isConfigured = true
    }

    func start() {
        sessionQueue.async { if self.isConfigured, !self.session.isRunning { self.session.startRunning() } }
    }

    func stop() {
        sessionQueue.async { if self.session.isRunning { self.session.stopRunning() } }
    }

    func setPaused(_ paused: Bool) {
        videoQueue.async { self.engine.isPaused = paused }
    }

    func setAutoCapture(_ enabled: Bool) {
        videoQueue.async { self.autoCaptureEnabled = enabled }
    }

    var hasTorch: Bool { device?.hasTorch ?? false }

    func setTorch(_ on: Bool) {
        sessionQueue.async {
            guard let d = self.device, d.hasTorch, (try? d.lockForConfiguration()) != nil else { return }
            d.torchMode = on ? .on : .off
            d.unlockForConfiguration()
        }
    }

    /// 撮影が完了したことをエンジンに記録する（同じ名刺の再撮影防止）。
    func markCaptured(hash: UInt64?) {
        videoQueue.async {
            self.engine.didCapture(at: CACurrentMediaTime(), hash: hash)
            self.captureInFlight = false
        }
    }

    func markCaptureFailed() {
        videoQueue.async { self.captureInFlight = false }
    }

    // MARK: - 撮影

    func capturePhoto() async throws -> Data {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Data, Error>) in
            sessionQueue.async {
                let settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
                settings.photoQualityPrioritization = .balanced
                settings.maxPhotoDimensions = self.photoOutput.maxPhotoDimensions
                if self.photoOutput.supportedFlashModes.contains(.off) { settings.flashMode = .off }
                self.lock.lock()
                self.photoContinuations[settings.uniqueID] = cont
                self.lock.unlock()
                self.photoOutput.capturePhoto(with: settings, delegate: self)
            }
        }
    }
}

extension CameraService: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        // 約 10fps に間引いて解析
        frameCounter += 1
        guard frameCounter % 3 == 0, let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let now = CACurrentMediaTime()
        let result = analyzer.analyze(pixelBuffer, isAdjustingFocus: device?.isAdjustingFocus ?? false, timestamp: now)
        var shouldCapture = false
        let decision = engine.process(result.observation)
        var guidance: AutoCaptureEngine.Guidance
        switch decision {
        case .wait(let g): guidance = g
        case .capture:
            guidance = .capturing
            if autoCaptureEnabled && !captureInFlight {
                captureInFlight = true
                shouldCapture = true
            }
        }
        if !autoCaptureEnabled && decision == .capture { guidance = .holdStill }
        onFrame?(FrameUpdate(quad: result.quad, imageSize: result.imageSize, guidance: guidance,
                             shouldCapture: shouldCapture, hash: result.observation.hash))
    }
}

extension CameraService: AVCapturePhotoCaptureDelegate {
    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        lock.lock()
        let cont = photoContinuations.removeValue(forKey: photo.resolvedSettings.uniqueID)
        lock.unlock()
        if let error { cont?.resume(throwing: error); return }
        guard let data = photo.fileDataRepresentation() else { cont?.resume(throwing: CameraError.captureFailed); return }
        cont?.resume(returning: data)
    }
}
