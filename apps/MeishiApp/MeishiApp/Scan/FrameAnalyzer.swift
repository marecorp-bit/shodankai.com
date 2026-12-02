import Foundation
import Vision
import CoreVideo
import MeishiCore

/// カメラ映像 1 フレームから、名刺の四隅・明るさ・鮮鋭度・知覚ハッシュを求める。
/// ビデオキュー上で呼ばれる。
final class FrameAnalyzer {
    private let rectangleRequest: VNDetectRectanglesRequest = {
        let r = VNDetectRectanglesRequest()
        // 名刺は 55×91mm（縦横比 約 0.60）。傾きや遠近を考慮して幅を持たせる。
        r.minimumAspectRatio = 0.45
        r.maximumAspectRatio = 0.85
        r.minimumSize = 0.25
        r.quadratureTolerance = 20
        r.minimumConfidence = 0.75
        r.maximumObservations = 1
        return r
    }()

    struct Result {
        var observation: FrameObservation
        /// 表示用の四隅（左上原点の正規化座標）
        var quad: Quad?
        var imageSize: CGSize
    }

    func analyze(_ pixelBuffer: CVPixelBuffer, isAdjustingFocus: Bool, timestamp: TimeInterval) -> Result {
        let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
        try? handler.perform([rectangleRequest])
        let rect = rectangleRequest.results?.first
        // Vision は左下原点 → 左上原点に変換
        let quad = rect.map { r in
            Quad(topLeft: .init(x: r.topLeft.x, y: 1 - r.topLeft.y),
                 topRight: .init(x: r.topRight.x, y: 1 - r.topRight.y),
                 bottomRight: .init(x: r.bottomRight.x, y: 1 - r.bottomRight.y),
                 bottomLeft: .init(x: r.bottomLeft.x, y: 1 - r.bottomLeft.y))
        }

        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
        let width = CVPixelBufferGetWidthOfPlane(pixelBuffer, 0)
        let height = CVPixelBufferGetHeightOfPlane(pixelBuffer, 0)
        let size = CGSize(width: width, height: height)
        guard let base = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0) else {
            return Result(observation: FrameObservation(quad: quad, brightness: 0.5, sharpness: 1, isAdjustingFocus: isAdjustingFocus, hash: nil, timestamp: timestamp), quad: quad, imageSize: size)
        }
        let stride = CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0)
        let luma = base.assumingMemoryBound(to: UInt8.self)
        @inline(__always) func px(_ x: Int, _ y: Int) -> Int {
            Int(luma[min(max(y, 0), height - 1) * stride + min(max(x, 0), width - 1)])
        }

        // 解析範囲：名刺の外接矩形（無ければ中央部）
        var minX = Int(Double(width) * 0.2), maxX = Int(Double(width) * 0.8)
        var minY = Int(Double(height) * 0.3), maxY = Int(Double(height) * 0.7)
        if let q = quad {
            minX = Int(q.points.map(\.x).min()! * Double(width)); maxX = Int(q.points.map(\.x).max()! * Double(width))
            minY = Int(q.points.map(\.y).min()! * Double(height)); maxY = Int(q.points.map(\.y).max()! * Double(height))
        }
        minX = max(1, minX); minY = max(1, minY); maxX = min(width - 2, maxX); maxY = min(height - 2, maxY)
        guard maxX > minX + 20, maxY > minY + 20 else {
            return Result(observation: FrameObservation(quad: quad, brightness: 0.5, sharpness: 0, isAdjustingFocus: isAdjustingFocus, hash: nil, timestamp: timestamp), quad: quad, imageSize: size)
        }

        // 明るさ（平均輝度）とラプラシアン分散（鮮鋭度）を間引きサンプリングで計算
        let step = max(2, (maxX - minX) / 120)
        var sum = 0, count = 0
        var lapSum = 0.0, lapSq = 0.0
        var y = minY
        while y < maxY {
            var x = minX
            while x < maxX {
                let c = px(x, y)
                sum += c; count += 1
                let lap = Double(4 * c - px(x - 1, y) - px(x + 1, y) - px(x, y - 1) - px(x, y + 1))
                lapSum += lap; lapSq += lap * lap
                x += step
            }
            y += step
        }
        let brightness = Double(sum) / Double(max(count, 1)) / 255
        let mean = lapSum / Double(max(count, 1))
        let variance = lapSq / Double(max(count, 1)) - mean * mean
        // 経験的な正規化（端末での調整用に AutoCaptureConfig.minSharpness と合わせて使う）
        let sharpness = min(variance / 300, 1)

        // dHash: 外接矩形を 9×8 に分割し、各セルの 3×3 平均を使う
        var cells = [UInt8](repeating: 0, count: 72)
        let cw = Double(maxX - minX) / 9, ch = Double(maxY - minY) / 8
        for gy in 0..<8 {
            for gx in 0..<9 {
                let cx = minX + Int((Double(gx) + 0.5) * cw), cy = minY + Int((Double(gy) + 0.5) * ch)
                var s = 0
                for dy in -1...1 { for dx in -1...1 { s += px(cx + dx * 2, cy + dy * 2) } }
                cells[gy * 9 + gx] = UInt8(s / 9)
            }
        }
        let hash = PerceptualHash.dHash(cells)

        let obs = FrameObservation(quad: quad, brightness: brightness, sharpness: sharpness,
                                   isAdjustingFocus: isAdjustingFocus, hash: hash, timestamp: timestamp)
        return Result(observation: obs, quad: quad, imageSize: size)
    }
}
