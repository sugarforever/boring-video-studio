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
        .target(name: "RecorderCore"),
        .executableTarget(name: "NarrationRecorder", dependencies: ["RecorderCore"]),
        .executableTarget(name: "RecorderCLI", dependencies: ["RecorderCore"]),
        .testTarget(name: "RecorderCoreTests", dependencies: ["RecorderCore"]),
    ]
)
