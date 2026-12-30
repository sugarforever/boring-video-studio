// swift-tools-version: 6.2

import PackageDescription

let package = Package(
    name: "NarrationRecorder",
    platforms: [.macOS(.v26)],
    products: [
        .executable(name: "NarrationRecorder", targets: ["NarrationRecorder"]),
        .executable(name: "narration-recorder", targets: ["RecorderCLI"]),
    ],
    targets: [
        .target(
            name: "CRapidFuzz", exclude: ["VENDOR.md", "vendor/LICENSE"],
            cxxSettings: [.headerSearchPath("vendor")]
        ),
        .target(name: "RecorderCore", dependencies: ["CRapidFuzz"]),
        .executableTarget(name: "NarrationRecorder", dependencies: ["RecorderCore"]),
        .executableTarget(name: "RecorderCLI", dependencies: ["RecorderCore"]),
        .testTarget(name: "RecorderCoreTests", dependencies: ["RecorderCore"]),
    ],
    cxxLanguageStandard: .cxx17
)
