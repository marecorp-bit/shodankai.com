import Foundation
import MeishiCore

/// 設定値（UserDefaults）。画面側は @AppStorage で同じキーを使う。
enum AppSettings {
    enum Key {
        static let autoRegister = "ocr.autoRegister"
        static let minConfidence = "ocr.minConfidence"
        static let allowMissingCompany = "ocr.allowMissingCompany"
        static let retryEnabled = "ocr.retryEnabled"
        static let languageCorrection = "ocr.languageCorrection"
        static let autoCapture = "scan.autoCapture"
        static let captureSound = "scan.sound"
        static let pairMode = "scan.pairMode"
        static let appLock = "privacy.appLock"
        static let excludeFromDeviceBackup = "privacy.excludeFromDeviceBackup"
        static let hideInAppSwitcher = "privacy.hideInAppSwitcher"
    }

    static func registerDefaults() {
        UserDefaults.standard.register(defaults: [
            Key.autoRegister: true,
            Key.minConfidence: 0.3,
            Key.allowMissingCompany: false,
            Key.retryEnabled: true,
            Key.languageCorrection: true,
            Key.autoCapture: true,
            Key.captureSound: true,
            Key.pairMode: false,
            Key.appLock: false,
            Key.excludeFromDeviceBackup: false,
            Key.hideInAppSwitcher: true,
        ])
    }

    struct Snapshot: Sendable {
        var autoRegister: Bool
        var retryEnabled: Bool
        var policy: QualityPolicy
        var ocrOptions: VisionOCR.Options
    }

    static func snapshot() -> Snapshot {
        let d = UserDefaults.standard
        var options = VisionOCR.Options()
        options.usesLanguageCorrection = d.bool(forKey: Key.languageCorrection)
        return Snapshot(
            autoRegister: d.bool(forKey: Key.autoRegister),
            retryEnabled: d.bool(forKey: Key.retryEnabled),
            policy: QualityPolicy(minKeyFieldConfidence: Float(d.double(forKey: Key.minConfidence)),
                                  allowMissingCompany: d.bool(forKey: Key.allowMissingCompany)),
            ocrOptions: options
        )
    }
}
