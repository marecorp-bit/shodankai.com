import Foundation
import Vision
import CoreImage
import MeishiCore

/// Apple Vision による端末内 OCR。ネットワーク通信は行わない（無料・従量課金なし）。
/// 日本語認識には iOS 16 以降の VNRecognizeTextRequestRevision3 が必要。
enum VisionOCR {
    struct Options: Sendable {
        var languages = ["ja-JP", "en-US"]
        var usesLanguageCorrection = true
        var customWords: [String] = []
    }

    /// 文字認識を実行し、行ごとの文字列・座標（左上原点の正規化座標）・信頼度を返す。
    static func recognize(_ image: CGImage, orientation: CGImagePropertyOrientation = .up, options: Options = Options()) throws -> [OCRLine] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.revision = VNRecognizeTextRequestRevision3
        request.recognitionLanguages = options.languages
        request.usesLanguageCorrection = options.usesLanguageCorrection
        request.automaticallyDetectsLanguage = false
        request.minimumTextHeight = 0.01 // 小さい文字も拾う
        if !options.customWords.isEmpty { request.customWords = options.customWords }

        let handler = VNImageRequestHandler(cgImage: image, orientation: orientation, options: [:])
        try handler.perform([request])
        let observations = request.results ?? []
        return observations.compactMap { obs in
            guard let top = obs.topCandidates(1).first else { return nil }
            let bb = obs.boundingBox // 左下原点
            return OCRLine(
                text: top.string,
                confidence: top.confidence,
                box: OCRRect(x: bb.minX, y: 1 - bb.maxY, width: bb.width, height: bb.height)
            )
        }
    }

    /// 日本語 OCR が使える端末・OS か。
    static var supportsJapanese: Bool {
        let request = VNRecognizeTextRequest()
        request.revision = VNRecognizeTextRequestRevision3
        request.recognitionLevel = .accurate
        let langs = (try? request.supportedRecognitionLanguages()) ?? []
        return langs.contains("ja-JP")
    }
}
