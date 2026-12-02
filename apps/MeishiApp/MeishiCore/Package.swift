// swift-tools-version:5.9
import PackageDescription

// 名刺アプリのプラットフォーム非依存ロジック。
// Foundation のみに依存し、Linux / macOS / iOS でビルド・テストできる。
let package = Package(
    name: "MeishiCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "MeishiCore", targets: ["MeishiCore"])
    ],
    targets: [
        .target(name: "MeishiCore"),
        .testTarget(name: "MeishiCoreTests", dependencies: ["MeishiCore"])
    ]
)
