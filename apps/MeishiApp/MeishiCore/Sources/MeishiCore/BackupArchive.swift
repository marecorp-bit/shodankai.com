import Foundation

/// バックアップ用の単純なアーカイブ形式（平文側）。
///
///     "MSAR1\n"
///     繰り返し: [UInt32 パス長][パス UTF-8][UInt64 データ長][データ]
///     終端:     [UInt32 0]
///
/// 書き出しは逐次（sink に渡す）、読み込みは `feed` で少しずつ与える。
/// 暗号化はこの外側（ChunkFramer + AES-GCM）で行う。
public enum BackupArchive {
    public static let magic = Data("MSAR1\n".utf8)

    public enum ArchiveError: Error, Equatable {
        case badMagic, truncated, invalidPath
    }

    public final class Writer {
        private let sink: (Data) throws -> Void
        public init(sink: @escaping (Data) throws -> Void) throws {
            self.sink = sink
            try sink(BackupArchive.magic)
        }
        public func add(path: String, data: Data) throws {
            let p = Data(path.utf8)
            precondition(!p.isEmpty)
            var header = Data()
            header.appendInteger(UInt32(p.count))
            header.append(p)
            header.appendInteger(UInt64(data.count))
            try sink(header)
            try sink(data)
        }
        public func finish() throws {
            var end = Data(); end.appendInteger(UInt32(0))
            try sink(end)
        }
    }

    public final class Reader {
        private var buffer = Data()
        private var sawMagic = false
        public private(set) var finished = false
        public init() {}

        /// データを追加し、完成したエントリを返す。
        public func feed(_ data: Data) throws -> [(path: String, data: Data)] {
            buffer.append(data)
            var out: [(String, Data)] = []
            if !sawMagic {
                guard buffer.count >= magic.count else { return [] }
                guard buffer.prefix(magic.count) == magic else { throw ArchiveError.badMagic }
                buffer.removeFirst(magic.count)
                sawMagic = true
            }
            while !finished {
                guard buffer.count >= 4 else { break }
                let pathLen = Int(buffer.readInteger(UInt32.self, at: 0))
                if pathLen == 0 { finished = true; buffer.removeFirst(4); break }
                guard buffer.count >= 4 + pathLen + 8 else { break }
                let dataLen = Int(buffer.readInteger(UInt64.self, at: 4 + pathLen))
                guard buffer.count >= 4 + pathLen + 8 + dataLen else { break }
                let start = buffer.startIndex
                let pathData = buffer[(start + 4)..<(start + 4 + pathLen)]
                guard let path = String(data: pathData, encoding: .utf8), !path.contains(".."), !path.hasPrefix("/") else {
                    throw ArchiveError.invalidPath
                }
                let bodyStart = start + 4 + pathLen + 8
                let body = Data(buffer[bodyStart..<(bodyStart + dataLen)])
                buffer.removeFirst(4 + pathLen + 8 + dataLen)
                buffer = Data(buffer) // インデックスを 0 始まりに戻す
                out.append((path, body))
            }
            return out
        }

        public func close() throws {
            if !finished { throw ArchiveError.truncated }
        }
    }
}

/// 暗号化済みチャンクの枠付け: [UInt32 長さ][バイト列] の繰り返し。
public enum ChunkFramer {
    public static func frame(_ chunk: Data) -> Data {
        var d = Data(); d.appendInteger(UInt32(chunk.count)); d.append(chunk); return d
    }

    public final class Deframer {
        private var buffer = Data()
        public init() {}
        public func feed(_ data: Data) -> [Data] {
            buffer.append(data)
            var out: [Data] = []
            while buffer.count >= 4 {
                let len = Int(buffer.readInteger(UInt32.self, at: 0))
                guard buffer.count >= 4 + len else { break }
                let s = buffer.startIndex
                out.append(Data(buffer[(s + 4)..<(s + 4 + len)]))
                buffer = Data(buffer[(s + 4 + len)...])
            }
            return out
        }
        public var hasRemainder: Bool { !buffer.isEmpty }
    }
}

extension Data {
    mutating func appendInteger<T: FixedWidthInteger>(_ v: T) {
        var be = v.bigEndian
        Swift.withUnsafeBytes(of: &be) { append(contentsOf: $0) }
    }
    func readInteger<T: FixedWidthInteger>(_ type: T.Type, at offset: Int) -> T {
        var v: T = 0
        let size = MemoryLayout<T>.size
        for i in 0..<size {
            v = (v << 8) | T(self[startIndex + offset + i])
        }
        return v
    }
}
