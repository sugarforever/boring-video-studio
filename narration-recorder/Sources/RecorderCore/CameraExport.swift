import CryptoKit
import Foundation

// Detect local replacements without reading gigabytes on the capture/UI queue.
struct MediaStamp: Codable, Equatable, Sendable {
    let file: UInt64
    let bytes: UInt64
    let modified: Date

    init(_ url: URL) throws {
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        guard let file = attributes[.systemFileNumber] as? NSNumber,
              let bytes = attributes[.size] as? NSNumber,
              let date = attributes[.modificationDate] as? Date else { throw RecorderError.invalidPath(url.path) }
        self.file = file.uint64Value
        self.bytes = bytes.uint64Value
        modified = date
    }
}

public struct CameraExport {
    private let options: [String: String]
    public init(options: [String: String]) { self.options = options }

    private struct Track: Decodable {
        let codec_type: String
        let codec_name: String?
        let width, height: Int?
        let duration, start_time: String?
        struct SideData: Decodable { let rotation: Int? }
        let side_data_list: [SideData]?

        var seconds: Double { duration.flatMap(Double.init) ?? 0 }
        var start: Double { start_time.flatMap(Double.init) ?? 0 }
        var size: VideoSize {
            let rotate = side_data_list?.compactMap(\.rotation).first ?? 0
            return rotate % 180 == 0 ? VideoSize(width ?? 0, height ?? 0) : VideoSize(height ?? 0, width ?? 0)
        }
    }

    private func run(_ tool: String, _ arguments: [String]) throws -> Data {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = [tool, "-v", "error"] + arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        try process.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            throw RecorderError.invalidTake("\(tool) failed. Check FFmpeg installation and input media.")
        }
        return data
    }

    private func tracks(_ file: URL) throws -> [Track] {
        struct Probe: Decodable { let streams: [Track] }
        let data = try run("ffprobe", ["-show_entries",
            "stream=codec_type,codec_name,width,height,duration,start_time:stream_side_data=rotation",
            "-of", "json", file.path])
        return try JSONDecoder().decode(Probe.self, from: data).streams
    }

    private func source(_ store: SessionStore) throws -> HandoffManifest.Selection {
        let snapshot = try store.snapshot()
        let mismatch = RecorderError.invalidTake("Camera export requires the current submitted video take and matching original and edit.")
        guard snapshot.state.phase == .submitted, let delivery = snapshot.handoff,
              delivery.handoffId == options["--handoff-id"], let item = delivery.selections.first,
              item.takeId == options["--take-id"], item.takeId == snapshot.state.selectedTakeId,
              let take = snapshot.state.takes.first(where: { $0.id == item.takeId }), take.mode == .video,
              (item.originalMedia ?? item.media) == take.media else { throw mismatch }
        let original = store.directory.appendingPathComponent(take.media)
        if let stamp = take.originalStamp, try MediaStamp(original) != stamp { throw mismatch }
        if let path = item.editTimeline {
            let bytes = try Data(contentsOf: store.directory.appendingPathComponent(path))
            let timeline = try JSONDecoder().decode(SegmentTimeline.self, from: bytes)
            guard let edit = try store.editedTake(id: take.id), edit.media == item.media,
                  timeline.durationMs == take.durationMs, !timeline.retained.isEmpty,
                  timeline.retained.allSatisfy({ $0.startMs >= 0 && $0.startMs < $0.endMs && $0.endMs <= take.durationMs }),
                  timeline.appliedCutCount == edit.cutCount,
                  abs(Double(item.durationMs) - timeline.retained.reduce(0.0) { $0 + Double($1.endMs - $1.startMs) }) <= 120
            else { throw mismatch }
            if let digest = edit.timelineDigest, digest != Data(SHA256.hash(data: bytes)) { throw mismatch }
            if let stamp = edit.editedStamp, try MediaStamp(store.directory.appendingPathComponent(item.media)) != stamp {
                throw mismatch
            }
        }
        return item
    }

    // External masters require an explicit review record for this exact delivery.
    private struct Review: Decodable {
        let handoffId, takeId, mediaSHA256, originalSHA256, audioSHA256: String
        let timelineSHA256: String?
    }

    private func digest(_ url: URL) throws -> String {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        var hash = SHA256()
        while let block = try file.read(upToCount: 1024 * 1024), !block.isEmpty { hash.update(data: block) }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private func reviewedAudio(_ item: HandoffManifest.Selection, in folder: URL) throws -> URL? {
        if options["--audio"] == nil && options["--review"] == nil { return nil }
        guard let path = options["--audio"], let record = options["--review"] else {
            throw RecorderError.invalidTake("Supply both --audio and --review for an approved WAV.")
        }
        let audio = URL(fileURLWithPath: path)
        let review = try JSONDecoder().decode(Review.self, from: Data(contentsOf: URL(fileURLWithPath: record)))
        guard audio.pathExtension.lowercased() == "wav", review.handoffId == options["--handoff-id"],
              review.takeId == item.takeId, review.audioSHA256 == (try digest(audio)),
              review.mediaSHA256 == (try digest(folder.appendingPathComponent(item.media))),
              review.originalSHA256 == (try digest(folder.appendingPathComponent(item.originalMedia ?? item.media))),
              review.timelineSHA256 == (try item.editTimeline.map { try digest(folder.appendingPathComponent($0)) })
        else { throw RecorderError.invalidTake("The reviewed narration does not match this delivery.") }
        return audio
    }

    private func composition(camera: VideoSize, background: VideoSize?) throws -> String {
        var w = camera.width, h = camera.height
        guard w > 0, h > 0 else { throw RecorderError.invalidTake("Invalid camera dimensions.") }
        let ratio: Double
        switch options["--aspect"] ?? "source" {
        case "source": ratio = Double(w) / Double(h)
        case "1:1": ratio = 1
        case "16:9": ratio = 16.0 / 9
        case "9:16": ratio = 9.0 / 16
        case "4:3": ratio = 4.0 / 3
        default: throw RecorderError.invalidTake("Unsupported camera aspect.")
        }
        w = min(w, Int((Double(h) * ratio).rounded())) / 2 * 2
        h = min(h, Int((Double(w) / ratio).rounded())) / 2 * 2
        let cameraFilter = "[0:v:0]crop=\(w):\(h),setsar=1"
        let invalid = RecorderError.invalidTake("Check background, corner, pixel width and inset.")
        guard let bg = background else {
            guard options["--width"] == nil, options["--inset"] == nil, options["--corner"] == nil else { throw invalid }
            return cameraFilter + "[video]"
        }
        guard let width = Int(options["--width"] ?? String(bg.width / 8 * 2)),
              let inset = Int(options["--inset"] ?? "24"), width > 0, width <= bg.width, width.isMultiple(of: 2),
              inset >= 0, inset <= min(bg.width, bg.height), w > 0 else { throw invalid }
        let height = Int((Double(width * h) / Double(w * 2)).rounded()) * 2
        guard height > 0, width + inset <= bg.width, height + inset <= bg.height else { throw invalid }
        let corner = options["--corner"] ?? "bottom-right"
        guard ["top-left", "top-right", "bottom-left", "bottom-right"].contains(corner) else { throw invalid }
        let x = corner.hasSuffix("left") ? inset : bg.width - width - inset
        let y = corner.hasPrefix("top") ? inset : bg.height - height - inset
        return cameraFilter + ",scale=\(width):\(height),setsar=1[cam];" +
            "[1:v:0]setpts=PTS-STARTPTS[bg];[bg][cam]overlay=\(x):\(y)[video]"
    }

    public func export(from store: SessionStore) throws -> String {
        guard let path = options["--output"] else { throw RecorderError.invalidTake("Missing --output.") }
        let output = URL(fileURLWithPath: path)
        let manager = FileManager.default
        guard output.pathExtension.lowercased() == "mp4", !manager.fileExists(atPath: output.path) else {
            throw RecorderError.invalidTake("Choose a new MP4 output path.")
        }
        let item = try source(store)
        let media = store.directory.appendingPathComponent(item.media)
        let streams = try tracks(media)
        let audio = try reviewedAudio(item, in: store.directory)
        let sound = try audio.map { try tracks($0) } ?? streams
        let duration = Double(item.durationMs) / 1000
        guard let video = streams.first(where: { $0.codec_type == "video" }),
              let voice = sound.first(where: { $0.codec_type == "audio" }),
              sound.filter({ $0.codec_type == "audio" }).count == 1,
              abs(video.start + video.seconds - duration) <= 0.12,
              abs(voice.start + voice.seconds - duration) <= 0.12 else {
            throw RecorderError.invalidTake("Camera and narration durations must match the submitted timeline.")
        }
        let end = voice.start + voice.seconds
        var args = ["-nostdin", "-n", "-i", media.path]
        var background: VideoSize?
        if let path = options["--background"] {
            let file = URL(fileURLWithPath: path)
            guard let track = try tracks(file).first(where: { $0.codec_type == "video" }), track.seconds >= end else {
                throw RecorderError.invalidTake("Background video must cover the entire narration.")
            }
            background = track.size
            args += ["-i", file.path]
        }
        if let audio { args += ["-i", audio.path] }
        let index = audio == nil ? 0 : (background == nil ? 1 : 2)
        // The submitted MOV already carries every cut and effect. Never reapply the timeline.
        let filter = try composition(camera: video.size, background: background)
        let temp = output.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).mp4")
        defer { try? manager.removeItem(at: temp) }
        _ = try run("ffmpeg", args + ["-filter_complex", filter, "-map", "[video]", "-map", "\(index):a:0",
            "-t", String(end), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
            "-movflags", "+faststart", temp.path])
        let result = try tracks(temp)
        guard result.count == 2, Set(result.compactMap(\.codec_name)) == ["aac", "h264"],
              result.allSatisfy({ abs($0.seconds + $0.start - end) <= 0.12 }),
              try source(store) == item else { throw RecorderError.invalidTake("Export verification failed.") }
        try manager.linkItem(at: temp, to: output)
        return output.path
    }
}
