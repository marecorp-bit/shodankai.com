import Foundation
import UIKit
import ImageIO

/// 名刺画像をファイルとして保存する（DB には相対ファイル名だけを持つ）。
/// 保存先: Application Support/Meishi/Images
enum ImageStore {
    static var baseDirectory: URL {
        let url = URL.applicationSupportDirectory.appending(path: "Meishi", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    static var imagesDirectory: URL {
        let url = baseDirectory.appending(path: "Images", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    static func url(for file: String) -> URL { imagesDirectory.appending(path: file) }

    /// 画像を保存しファイル名を返す。バックグラウンド処理でも読めるよう、初回ロック解除後は読み取り可能な保護クラスにする。
    @discardableResult
    static func save(_ data: Data, name: String) throws -> String {
        try data.write(to: url(for: name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return name
    }

    static func load(_ file: String) -> Data? {
        guard !file.isEmpty else { return nil }
        return try? Data(contentsOf: url(for: file))
    }

    static func exists(_ file: String) -> Bool {
        !file.isEmpty && FileManager.default.fileExists(atPath: url(for: file).path)
    }

    static func delete(_ file: String) {
        guard !file.isEmpty else { return }
        try? FileManager.default.removeItem(at: url(for: file))
    }

    /// 表示用に縮小して読み込む（大量の画像でもメモリを圧迫しない）。
    static func thumbnail(_ file: String, maxPixel: CGFloat) -> UIImage? {
        guard !file.isEmpty, let src = CGImageSourceCreateWithURL(url(for: file) as CFURL, nil) else { return nil }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        return UIImage(cgImage: cg)
    }

    static func directorySize(_ url: URL) -> Int64 {
        guard let e = FileManager.default.enumerator(at: url, includingPropertiesForKeys: [.totalFileAllocatedSizeKey]) else { return 0 }
        var total: Int64 = 0
        for case let f as URL in e {
            total += Int64((try? f.resourceValues(forKeys: [.totalFileAllocatedSizeKey]).totalFileAllocatedSize) ?? 0)
        }
        return total
    }

    static func allFiles() -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: imagesDirectory.path)) ?? []
    }

    static func deleteAll() {
        try? FileManager.default.removeItem(at: imagesDirectory)
    }

    /// 端末の iCloud バックアップ対象から除外するか。
    static func setExcludedFromDeviceBackup(_ excluded: Bool) {
        var url = baseDirectory
        var values = URLResourceValues()
        values.isExcludedFromBackup = excluded
        try? url.setResourceValues(values)
    }
}
