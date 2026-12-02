import Foundation
import SwiftData
import CryptoKit
import CommonCrypto
import MeishiCore

/// 暗号化バックアップ。
///
/// ファイル形式（.meishibackup）:
///
///     "MEISHIBK" + 版数(1byte) + ソルト(16byte) + PBKDF2反復回数(UInt32)
///     以降: [UInt32 長さ][AES-256-GCM 暗号文（nonce+暗号文+tag）] の繰り返し
///
/// - 鍵はパスワードから PBKDF2-HMAC-SHA256（60万回）で導出し、ファイルにもアプリにも保存しない。
/// - 各チャンクの AAD に通し番号と最終フラグを入れ、並べ替え・切り詰めを検出する。
/// - 平文は BackupArchive（data.json + 画像ファイル群）。
enum BackupService {
    static let magic = Data("MEISHIBK".utf8)
    static let version: UInt8 = 1
    static let iterations: UInt32 = 600_000
    static let chunkSize = 1 << 20

    enum BackupError: LocalizedError {
        case weakPassword, badFile, wrongPassword, corrupted, keyDerivationFailed
        var errorDescription: String? {
            switch self {
            case .weakPassword: return "パスワードは8文字以上にしてください。"
            case .badFile: return "バックアップファイルではありません。"
            case .wrongPassword: return "パスワードが違うか、ファイルが壊れています。"
            case .corrupted: return "バックアップファイルが壊れています（途中で切れている可能性があります）。"
            case .keyDerivationFailed: return "暗号鍵を作成できませんでした。"
            }
        }
    }

    // MARK: - 鍵

    static func deriveKey(password: String, salt: Data, iterations: UInt32) throws -> SymmetricKey {
        var derived = Data(count: 32)
        let pw = Data(password.utf8)
        let status = derived.withUnsafeMutableBytes { out in
            salt.withUnsafeBytes { s in
                pw.withUnsafeBytes { p in
                    CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2),
                                         p.baseAddress?.assumingMemoryBound(to: CChar.self), pw.count,
                                         s.baseAddress?.assumingMemoryBound(to: UInt8.self), salt.count,
                                         CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), iterations,
                                         out.baseAddress?.assumingMemoryBound(to: UInt8.self), 32)
                }
            }
        }
        guard status == Int32(kCCSuccess) else { throw BackupError.keyDerivationFailed }
        return SymmetricKey(data: derived)
    }

    static func aad(index: UInt64, final: Bool) -> Data {
        var d = Data()
        var be = index.bigEndian
        withUnsafeBytes(of: &be) { d.append(contentsOf: $0) }
        d.append(final ? 1 : 0)
        return d
    }

    // MARK: - 書き出し

    /// 暗号化しながらファイルへ書き出すシンク。
    final class EncryptingWriter {
        let handle: FileHandle
        let key: SymmetricKey
        var buffer = Data()
        var index: UInt64 = 0

        init(url: URL, password: String) throws {
            FileManager.default.createFile(atPath: url.path, contents: nil, attributes: [.protectionKey: FileProtectionType.complete])
            handle = try FileHandle(forWritingTo: url)
            // 暗号学的乱数によるソルト
            let salt = SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) }
            key = try BackupService.deriveKey(password: password, salt: salt, iterations: BackupService.iterations)
            var header = BackupService.magic
            header.append(BackupService.version)
            header.append(salt)
            var it = BackupService.iterations.bigEndian
            withUnsafeBytes(of: &it) { header.append(contentsOf: $0) }
            try handle.write(contentsOf: header)
        }

        func write(_ data: Data) throws {
            buffer.append(data)
            while buffer.count > BackupService.chunkSize {
                let chunk = buffer.prefix(BackupService.chunkSize)
                buffer = Data(buffer.dropFirst(BackupService.chunkSize))
                try seal(Data(chunk), final: false)
            }
        }

        func finish() throws {
            try seal(buffer, final: true)
            buffer = Data()
            try handle.close()
        }

        private func seal(_ chunk: Data, final: Bool) throws {
            let box = try AES.GCM.seal(chunk, using: key, authenticating: BackupService.aad(index: index, final: final))
            index += 1
            try handle.write(contentsOf: ChunkFramer.frame(box.combined!))
        }
    }

    /// 全データと画像を暗号化バックアップファイルに書き出す。
    @MainActor
    static func exportBackup(context: ModelContext, password: String) async throws -> URL {
        guard password.count >= 8 else { throw BackupError.weakPassword }
        let snapshot = try BackupSnapshot.make(from: context)
        let json = try JSONEncoder().encode(snapshot)
        let files = snapshot.scans.flatMap { [$0.originalFile, $0.processedFile] }.filter { !$0.isEmpty }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyyMMdd_HHmm"
        let stamp = f.string(from: Date())
        let url = FileManager.default.temporaryDirectory.appending(path: "名刺帳バックアップ_\(stamp).meishibackup")
        try? FileManager.default.removeItem(at: url)

        try await Task.detached(priority: .userInitiated) {
            let writer = try EncryptingWriter(url: url, password: password)
            let archive = try BackupArchive.Writer { try writer.write($0) }
            try archive.add(path: "data.json", data: json)
            for f in Set(files) {
                if let d = ImageStore.load(f) { try archive.add(path: "images/\(f)", data: d) }
            }
            try archive.finish()
            try writer.finish()
        }.value
        return url
    }

    // MARK: - 復元

    /// バックアップを復号・検証する。成功したら復元用の一時ディレクトリとスナップショットを返す（現在のデータはまだ変更しない）。
    static func decryptBackup(url: URL, password: String) async throws -> (BackupSnapshot, URL) {
        try await Task.detached(priority: .userInitiated) {
            let accessing = url.startAccessingSecurityScopedResource()
            defer { if accessing { url.stopAccessingSecurityScopedResource() } }
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            let headerLen = magic.count + 1 + 16 + 4
            guard let header = try handle.read(upToCount: headerLen), header.count == headerLen,
                  header.prefix(magic.count) == magic, header[header.startIndex + magic.count] == version else {
                throw BackupError.badFile
            }
            let salt = header.subdata(in: (magic.count + 1)..<(magic.count + 17))
            let itData = header.suffix(4)
            let iters = itData.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
            let key = try deriveKey(password: password, salt: salt, iterations: iters)

            let tempDir = FileManager.default.temporaryDirectory.appending(path: "restore-\(UUID().uuidString)", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: tempDir.appending(path: "images"), withIntermediateDirectories: true)
            let deframer = ChunkFramer.Deframer()
            let reader = BackupArchive.Reader()
            var snapshot: BackupSnapshot?
            var index: UInt64 = 0
            var sawFinal = false
            while let data = try handle.read(upToCount: 1 << 20), !data.isEmpty {
                for frame in deframer.feed(data) {
                    guard !sawFinal else { throw BackupError.corrupted }
                    let box = try AES.GCM.SealedBox(combined: frame)
                    let plain: Data
                    if let p = try? AES.GCM.open(box, using: key, authenticating: aad(index: index, final: false)) {
                        plain = p
                    } else if let p = try? AES.GCM.open(box, using: key, authenticating: aad(index: index, final: true)) {
                        plain = p; sawFinal = true
                    } else {
                        throw index == 0 ? BackupError.wrongPassword : BackupError.corrupted
                    }
                    index += 1
                    for entry in try reader.feed(plain) {
                        if entry.path == "data.json" {
                            snapshot = try JSONDecoder().decode(BackupSnapshot.self, from: entry.data)
                        } else if entry.path.hasPrefix("images/") {
                            let name = String(entry.path.dropFirst("images/".count))
                            guard !name.contains("/") else { throw BackupError.corrupted }
                            try entry.data.write(to: tempDir.appending(path: "images").appending(path: name))
                        }
                    }
                }
            }
            guard sawFinal, !deframer.hasRemainder, let snapshot else { throw BackupError.corrupted }
            try reader.close()
            return (snapshot, tempDir)
        }.value
    }

    /// 検証済みのバックアップで現在のデータを置き換える。
    @MainActor
    static func restore(_ snapshot: BackupSnapshot, imagesFrom tempDir: URL, context: ModelContext) throws {
        try DataStore.deleteAll(in: context)
        // deleteAll が初期業種を作るので、復元する業種と入れ替える
        try context.delete(model: Industry.self)
        let imagesDir = tempDir.appending(path: "images")
        for name in (try? FileManager.default.contentsOfDirectory(atPath: imagesDir.path)) ?? [] {
            let dest = ImageStore.url(for: name)
            try? FileManager.default.removeItem(at: dest)
            try FileManager.default.moveItem(at: imagesDir.appending(path: name), to: dest)
        }
        snapshot.insert(into: context)
        try context.save()
        try? FileManager.default.removeItem(at: tempDir)
    }
}
