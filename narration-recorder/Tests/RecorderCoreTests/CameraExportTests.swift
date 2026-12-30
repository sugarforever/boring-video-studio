import CryptoKit
import XCTest
@testable import RecorderCore

@MainActor
final class CameraExportTests: XCTestCase {
    private func run(_ tool: String, _ args: [String]) throws -> Data {
        let process = Process(), pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = [tool] + args
        process.standardOutput = pipe
        try process.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw RecorderError.invalidTake(tool) }
        return data
    }

    private func tone(_ url: URL, hz: Int) throws {
        let pcm = try run("ffmpeg", ["-v", "error", "-i", url.path, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"])
        let samples = pcm.withUnsafeBytes { Array($0.bindMemory(to: Int16.self)) }
        let middle = samples.dropFirst(1600).prefix(4000)
        let crossings = zip(middle, middle.dropFirst()).filter { $0 <= 0 && $1 > 0 }.count
        XCTAssertEqual(Double(crossings * 2), Double(hz), accuracy: 6)
    }

    func testSyntheticOriginalSizes() throws {
        guard (try? run("which", ["ffmpeg", "ffprobe"])) != nil else { throw XCTSkip("Install FFmpeg") }
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try SessionStore.prepare(request: RecordingRequest(requestId: "sizes", title: "Test", mode: .video, text: "Test"), workspace: root)
        for size in ["1280x720", "1920x1080", "3840x2160"] {
            let file = try store.makeTakeURL(id: size, mode: .video)
            _ = try run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=blue:size=\(size):rate=30",
                "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "0.4", "-c:v", "libx264",
                "-preset", "ultrafast", "-c:a", "aac", file.path])
            try store.completeTake(id: size, mode: .video, durationMs: 400, script: "Test")
            _ = try store.submit()
            let handoff = try XCTUnwrap(store.snapshot().handoff)
            let output = root.appendingPathComponent(size + ".mp4")
            let options = ["--output": output.path, "--take-id": size, "--handoff-id": handoff.handoffId]
            _ = try CameraExport(options: options).export(from: store)
            for url in [file, output] {
                let info = try run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries",
                    "stream=width,height,r_frame_rate:stream_side_data=rotation", "-of", "csv=p=0", url.path])
                XCTAssertEqual(String(decoding: info, as: UTF8.self), size.replacingOccurrences(of: "x", with: ",") + ",30/1\n")
            }
        }
    }

    func testNativeCutAndCameraDelivery() async throws {
        guard (try? run("which", ["ffmpeg", "ffprobe"])) != nil else { throw XCTSkip("Install FFmpeg") }
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("Video test \(UUID())")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        let script = "Today we are testing the recorder."
        let store = try SessionStore.prepare(request: RecordingRequest(requestId: "test", title: "Test", mode: .video, text: script), workspace: root)
        let original = try store.makeTakeURL(id: "first", mode: .video)
        let folder = original.deletingLastPathComponent()
        let edited = folder.appendingPathComponent("edited-test.mov")
        let timelineURL = folder.appendingPathComponent("segment-timeline.json")
        let bg = root.appendingPathComponent("background.mp4")
        let short = root.appendingPathComponent("short.mp4")
        for (file, frequency, duration) in [(original, 440, "2"), (bg, 880, "2"), (short, 880, "0.5")] {
            _ = try run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30",
                "-f", "lavfi", "-i", "sine=frequency=\(frequency)", "-t", duration, "-c:v", "libx264", "-c:a", "aac", file.path])
        }
        let raw = try Data(contentsOf: original)
        try store.completeTake(id: "first", mode: .video, durationMs: 2000, script: script)
        var progress = PromptProgress(script: script)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        for (text, start) in [("Today we are", 100), (script, 1200)] {
            let timing = text.components(separatedBy: " ").enumerated().map { index, word in
                let time = start + index * 100
                return PromptProgress.TimedText(text: index == 0 ? word : " " + word, span: .init(startMs: time, endMs: time + 100))
            }
            progress.receive(text, isFinal: true, timing: timing)
            _ = planner.consume(progress.events)
        }
        let timeline = planner.finish(durationMs: 2000)
        XCTAssertEqual(timeline.appliedCutCount, 1)
        try JSONEncoder().encode(timeline).write(to: timelineURL)
        let ms = try await EditedMedia.export(original: original, output: edited, mode: .video, timeline: timeline)
        XCTAssertEqual(Double(ms), 980, accuracy: 50)
        try store.publishEditedTake(id: "first", file: edited, durationMs: ms, cutCount: 1)
        _ = try store.submit(useEdited: true)
        let handoff = try XCTUnwrap(store.snapshot().handoff)
        let out = root.appendingPathComponent("author.mp4")
        var options = ["--output": out.path, "--take-id": "first", "--handoff-id": handoff.handoffId, "--aspect": "1:1"]
        func export(_ extra: [String: String] = [:]) throws {
            _ = try CameraExport(options: options.merging(extra) { _, new in new }).export(from: store)
        }
        XCTAssertThrowsError(try export(["--take-id": "other"]))
        XCTAssertThrowsError(try export(["--handoff-id": "other"]))
        XCTAssertThrowsError(try export(["--background": short.path]))
        XCTAssertThrowsError(try export(["--background": bg.path, "--width": "220"]))
        try export()
        XCTAssertThrowsError(try export())
        try tone(out, hz: 440)
        let size = try run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height",
                                      "-of", "csv=p=0", out.path])
        XCTAssertEqual(String(decoding: size, as: UTF8.self), "180,180\n")
        let pip = root.appendingPathComponent("pip.mp4")
        options["--output"] = pip.path
        options["--background"] = bg.path
        options["--corner"] = "bottom-left"
        try export()
        try tone(pip, hz: 440)
        let wav = root.appendingPathComponent("approved.wav")
        let review = root.appendingPathComponent("review.json")
        _ = try run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=660:duration=0.98", wav.path])
        func hash(_ url: URL) throws -> String {
            SHA256.hash(data: try Data(contentsOf: url)).map { String(format: "%02x", $0) }.joined()
        }
        options["--audio"] = wav.path
        options["--review"] = review.path
        options["--output"] = root.appendingPathComponent("reviewed.mp4").path
        var record = try ["takeId": "first", "handoffId": handoff.handoffId, "mediaSHA256": hash(original),
                          "originalSHA256": hash(original), "timelineSHA256": hash(timelineURL), "audioSHA256": hash(wav)]
        try JSONEncoder().encode(record).write(to: review)
        XCTAssertThrowsError(try export())
        record["mediaSHA256"] = try hash(edited)
        try JSONEncoder().encode(record).write(to: review)
        if let cli = ProcessInfo.processInfo.environment["CAMERA_TEST_CLI"] {
            let data = try run(cli, ["export-camera", "--workspace", root.path, "--id", store.id] + options.flatMap { [$0.key, $0.value] })
            let receipt = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
            XCTAssertEqual(receipt["cameraExportPath"] as? String, options["--output"])
            XCTAssertEqual(receipt["originalMediaPath"] as? String, original.path)
            XCTAssertEqual(receipt["editTimelinePath"] as? String, timelineURL.path)
            XCTAssertEqual(receipt["mediaPath"] as? String, edited.path)
        } else { try export() }
        try tone(URL(fileURLWithPath: try XCTUnwrap(options["--output"])), hz: 660)
        XCTAssertEqual(try Data(contentsOf: original), raw)
        options["--output"] = root.appendingPathComponent("invalid.mp4").path
        options["--audio"] = nil
        options["--review"] = nil
        try (Data(contentsOf: timelineURL) + Data(" ".utf8)).write(to: timelineURL)
        XCTAssertThrowsError(try export())
    }
}
