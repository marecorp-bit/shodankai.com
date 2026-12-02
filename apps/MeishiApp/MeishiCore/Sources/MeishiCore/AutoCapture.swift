import Foundation

/// 正規化座標の四角形（名刺の四隅）。
public struct Quad: Sendable, Hashable, Codable {
    public var topLeft: Point, topRight: Point, bottomRight: Point, bottomLeft: Point
    public struct Point: Sendable, Hashable, Codable {
        public var x: Double, y: Double
        public init(x: Double, y: Double) { self.x = x; self.y = y }
    }
    public init(topLeft: Point, topRight: Point, bottomRight: Point, bottomLeft: Point) {
        self.topLeft = topLeft; self.topRight = topRight; self.bottomRight = bottomRight; self.bottomLeft = bottomLeft
    }
    public var points: [Point] { [topLeft, topRight, bottomRight, bottomLeft] }
    public var center: Point {
        Point(x: points.map(\.x).reduce(0, +) / 4, y: points.map(\.y).reduce(0, +) / 4)
    }
    /// 面積（靴紐公式）。
    public var area: Double {
        let p = points
        var s = 0.0
        for i in 0..<4 { let j = (i + 1) % 4; s += p[i].x * p[j].y - p[j].x * p[i].y }
        return abs(s) / 2
    }
    /// 四隅の平均移動量。
    public func distance(to o: Quad) -> Double {
        zip(points, o.points).map { hypot($0.x - $1.x, $0.y - $1.y) }.reduce(0, +) / 4
    }
    /// すべての頂点が余白 margin を残して画面内にあるか。
    public func isInside(margin: Double) -> Bool {
        points.allSatisfy { $0.x >= margin && $0.x <= 1 - margin && $0.y >= margin && $0.y <= 1 - margin }
    }
}

/// 1 フレームの解析結果。
public struct FrameObservation: Sendable {
    public var quad: Quad?
    /// 平均輝度 0〜1
    public var brightness: Double
    /// 名刺領域の鮮鋭度（ラプラシアン分散など。端末で正規化した値）
    public var sharpness: Double
    /// レンズがピント合わせ中か
    public var isAdjustingFocus: Bool
    /// 名刺領域の 64bit 知覚ハッシュ（dHash）
    public var hash: UInt64?
    public var timestamp: TimeInterval

    public init(quad: Quad?, brightness: Double, sharpness: Double, isAdjustingFocus: Bool, hash: UInt64?, timestamp: TimeInterval) {
        self.quad = quad; self.brightness = brightness; self.sharpness = sharpness
        self.isAdjustingFocus = isAdjustingFocus; self.hash = hash; self.timestamp = timestamp
    }
}

public struct AutoCaptureConfig: Sendable, Codable, Hashable {
    public var edgeMargin = 0.02
    public var minArea = 0.12
    public var maxMovement = 0.012
    public var stableDuration: TimeInterval = 0.6
    public var minBrightness = 0.18
    // 白い名刺は平均輝度が高いのが普通なので、ほぼ真っ白（文字が見えない）のときだけ止める
    public var maxBrightness = 0.99
    public var minSharpness = 0.25
    public var cooldown: TimeInterval = 1.2
    /// 前回撮影と同じ名刺とみなすハッシュ距離（64bit 中）
    public var sameCardHamming = 10
    /// 名刺が取り除かれたとみなす連続未検出時間
    public var removalDuration: TimeInterval = 0.4
    public init() {}
}

/// 自動撮影の判定状態機械。カメラ非依存なので単体テストできる。
public struct AutoCaptureEngine: Sendable {
    public enum Guidance: String, Sendable {
        case searching = "名刺をかざしてください"
        case moveCloser = "もう少し近づけてください"
        case fitInFrame = "名刺全体を枠に入れてください"
        case tooDark = "暗すぎます。明るい場所で撮影してください"
        case tooBright = "反射しています。角度を変えてください"
        case focusing = "ピントを合わせています"
        case holdStill = "そのまま動かさないでください"
        case capturing = "撮影します"
        case sameCard = "撮影済みです。次の名刺をかざしてください"
        case cooldown = "処理中…次の名刺を準備してください"
        case paused = "一時停止中"
    }

    public enum Decision: Sendable, Equatable {
        case wait(Guidance)
        case capture
    }

    public var config: AutoCaptureConfig
    public var isPaused = false
    private var stableSince: TimeInterval?
    private var lastQuad: Quad?
    private var lastCaptureTime: TimeInterval = -.infinity
    private var lastCaptureHash: UInt64?
    /// 撮影後、名刺が一度外れるのを待っているか
    private var awaitingRemoval = false
    private var missingSince: TimeInterval?

    public init(config: AutoCaptureConfig = AutoCaptureConfig()) { self.config = config }

    public static func hamming(_ a: UInt64, _ b: UInt64) -> Int { (a ^ b).nonzeroBitCount }

    public mutating func process(_ f: FrameObservation) -> Decision {
        if isPaused { stableSince = nil; return .wait(.paused) }

        guard let quad = f.quad else {
            stableSince = nil; lastQuad = nil
            if awaitingRemoval {
                if missingSince == nil { missingSince = f.timestamp }
                if f.timestamp - (missingSince ?? f.timestamp) >= config.removalDuration { awaitingRemoval = false }
            }
            return .wait(awaitingRemoval ? .sameCard : .searching)
        }
        missingSince = nil

        if f.timestamp - lastCaptureTime < config.cooldown {
            lastQuad = quad
            return .wait(.cooldown)
        }
        // 同じ名刺の再撮影防止：一度外すか、内容（ハッシュ）が十分変わるまで待つ
        if awaitingRemoval {
            if let h = f.hash, let last = lastCaptureHash, Self.hamming(h, last) > config.sameCardHamming * 2 {
                awaitingRemoval = false
            } else {
                lastQuad = quad
                return .wait(.sameCard)
            }
        }
        if quad.area < config.minArea { stableSince = nil; lastQuad = quad; return .wait(.moveCloser) }
        if !quad.isInside(margin: config.edgeMargin) { stableSince = nil; lastQuad = quad; return .wait(.fitInFrame) }
        if f.brightness < config.minBrightness { stableSince = nil; lastQuad = quad; return .wait(.tooDark) }
        if f.brightness > config.maxBrightness { stableSince = nil; lastQuad = quad; return .wait(.tooBright) }

        let moved = lastQuad.map { quad.distance(to: $0) } ?? .infinity
        lastQuad = quad
        if moved > config.maxMovement {
            stableSince = f.timestamp
            return .wait(.holdStill)
        }
        if f.isAdjustingFocus || f.sharpness < config.minSharpness {
            return .wait(.focusing)
        }
        if stableSince == nil { stableSince = f.timestamp }
        guard f.timestamp - stableSince! >= config.stableDuration else { return .wait(.holdStill) }

        // 前回と同じ画像ならスキップ
        if let h = f.hash, let last = lastCaptureHash, Self.hamming(h, last) <= config.sameCardHamming {
            awaitingRemoval = true
            return .wait(.sameCard)
        }
        return .capture
    }

    /// 撮影を実行したことを記録する（手動撮影でも呼ぶ）。
    public mutating func didCapture(at time: TimeInterval, hash: UInt64?) {
        lastCaptureTime = time
        lastCaptureHash = hash
        awaitingRemoval = true
        stableSince = nil
        missingSince = nil
    }
}

/// 8x9 のグレースケール値から dHash（64bit）を計算する。
public enum PerceptualHash {
    /// - Parameter pixels: 幅 9 × 高さ 8 = 72 個の輝度値（行優先）
    public static func dHash(_ pixels: [UInt8]) -> UInt64 {
        precondition(pixels.count == 72)
        var h: UInt64 = 0
        for y in 0..<8 {
            for x in 0..<8 {
                h <<= 1
                if pixels[y * 9 + x] > pixels[y * 9 + x + 1] { h |= 1 }
            }
        }
        return h
    }
}
