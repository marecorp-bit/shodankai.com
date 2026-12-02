import Foundation

/// 正規化座標（0〜1、原点は画像の左上）の矩形。
public struct OCRRect: Codable, Hashable, Sendable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x; self.y = y; self.width = width; self.height = height
    }

    public var midX: Double { x + width / 2 }
    public var midY: Double { y + height / 2 }
    public var maxY: Double { y + height }
}

/// OCR が返した 1 行分の認識結果。
public struct OCRLine: Codable, Hashable, Sendable {
    public var text: String
    /// OCR エンジン（Vision）が返した信頼度 0〜1。独自の検証結果とは別に保持する。
    public var confidence: Float
    public var box: OCRRect

    public init(text: String, confidence: Float, box: OCRRect) {
        self.text = text; self.confidence = confidence; self.box = box
    }
}

/// 名刺の面。
public enum CardSide: String, Codable, Sendable, CaseIterable {
    case front, back
    public var label: String { self == .front ? "表面" : "裏面" }
}
