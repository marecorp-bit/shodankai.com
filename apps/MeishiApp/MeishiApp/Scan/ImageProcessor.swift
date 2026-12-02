import Foundation
import CoreImage
import CoreImage.CIFilterBuiltins
import Vision
import UIKit
import UniformTypeIdentifiers

/// 撮影画像の補正（四隅検出・台形補正・傾き補正・明るさ／コントラスト・ノイズ低減・解像度調整）。
final class ImageProcessor: @unchecked Sendable {
    static let shared = ImageProcessor()
    let context = CIContext(options: [.cacheIntermediates: false])

    /// 再解析で試す補正条件。同じ条件を繰り返さないよう順序を固定する。
    enum Variant: String, CaseIterable, Sendable {
        /// 台形補正 + 自動補正 + 軽いノイズ低減
        case standard
        /// グレースケール + 強めのコントラスト + シャープ（薄い文字・暗所向け）
        case highContrast
        /// 90°回転（縦書き・縦型名刺、横向きに撮影した名刺向け）
        case rotatedRight
        case rotatedLeft
        /// 四隅検出を使わず全体を補正（輪郭の誤検出対策）
        case uncropped

        var label: String {
            switch self {
            case .standard: return "標準補正"
            case .highContrast: return "高コントラスト"
            case .rotatedRight: return "右90°回転"
            case .rotatedLeft: return "左90°回転"
            case .uncropped: return "トリミングなし"
            }
        }
    }

    /// 撮影データ（JPEG/HEIC）を向きを反映した CIImage として読み込む。
    func load(_ data: Data) -> CIImage? {
        CIImage(data: data, options: [.applyOrientationProperty: true])
    }

    /// 画像全体から名刺の四隅を検出する。
    func detectCard(in image: CIImage) -> VNRectangleObservation? {
        let request = VNDetectRectanglesRequest()
        request.minimumAspectRatio = 0.45
        request.maximumAspectRatio = 0.85
        request.minimumSize = 0.2
        request.quadratureTolerance = 25
        request.minimumConfidence = 0.6
        request.maximumObservations = 1
        let handler = VNImageRequestHandler(ciImage: image, options: [:])
        try? handler.perform([request])
        return request.results?.first
    }

    /// 台形補正・傾き補正（四隅を長方形に引き伸ばす）。
    func perspectiveCorrect(_ image: CIImage, _ obs: VNRectangleObservation) -> CIImage {
        let w = image.extent.width, h = image.extent.height
        func p(_ n: CGPoint) -> CIVector { CIVector(x: image.extent.minX + n.x * w, y: image.extent.minY + n.y * h) }
        let f = CIFilter.perspectiveCorrection()
        f.inputImage = image
        f.topLeft = p(obs.topLeft).cgPointValue
        f.topRight = p(obs.topRight).cgPointValue
        f.bottomLeft = p(obs.bottomLeft).cgPointValue
        f.bottomRight = p(obs.bottomRight).cgPointValue
        guard var out = f.outputImage else { return image }
        out = out.transformed(by: CGAffineTransform(translationX: -out.extent.minX, y: -out.extent.minY))
        return out
    }

    /// OCR に適した解像度へ調整（長辺 1600〜3000px）。
    func normalizeResolution(_ image: CIImage) -> CIImage {
        let longSide = max(image.extent.width, image.extent.height)
        var scale: CGFloat = 1
        if longSide < 1600 { scale = 1600 / longSide }
        if longSide > 3000 { scale = 3000 / longSide }
        guard abs(scale - 1) > 0.01 else { return image }
        let f = CIFilter.lanczosScaleTransform()
        f.inputImage = image
        f.scale = Float(scale)
        f.aspectRatio = 1
        return f.outputImage ?? image
    }

    /// 明るさ・コントラストの自動補正とノイズ低減。
    func enhance(_ image: CIImage) -> CIImage {
        var img = image
        for filter in img.autoAdjustmentFilters(options: [.redEye: false]) {
            filter.setValue(img, forKey: kCIInputImageKey)
            if let o = filter.outputImage { img = o }
        }
        let nr = CIFilter.noiseReduction()
        nr.inputImage = img
        nr.noiseLevel = 0.02
        nr.sharpness = 0.4
        return nr.outputImage ?? img
    }

    func highContrast(_ image: CIImage) -> CIImage {
        var img = image
        if let doc = CIFilter(name: "CIDocumentEnhancer") {
            doc.setValue(img, forKey: kCIInputImageKey)
            doc.setValue(1.0, forKey: "inputAmount")
            if let o = doc.outputImage { img = o }
        }
        let cc = CIFilter.colorControls()
        cc.inputImage = img
        cc.saturation = 0
        cc.contrast = 1.45
        cc.brightness = 0.03
        img = cc.outputImage ?? img
        let sharpen = CIFilter.unsharpMask()
        sharpen.inputImage = img
        sharpen.radius = 2.0
        sharpen.intensity = 0.6
        return sharpen.outputImage ?? img
    }


    /// 補正条件ごとの画像を作る。
    func makeVariant(_ variant: Variant, original: CIImage, card: VNRectangleObservation?) -> CIImage {
        let cropped = card.map { perspectiveCorrect(original, $0) } ?? original
        switch variant {
        case .standard: return enhance(normalizeResolution(cropped))
        case .highContrast: return highContrast(normalizeResolution(cropped))
        case .rotatedRight: return enhance(normalizeResolution(cropped.oriented(.right)))
        case .rotatedLeft: return enhance(normalizeResolution(cropped.oriented(.left)))
        case .uncropped: return enhance(normalizeResolution(original))
        }
    }

    func cgImage(_ image: CIImage) -> CGImage? {
        context.createCGImage(image, from: image.extent)
    }

    func jpegData(_ cg: CGImage, quality: CGFloat = 0.85) -> Data? {
        UIImage(cgImage: cg).jpegData(compressionQuality: quality)
    }
}
