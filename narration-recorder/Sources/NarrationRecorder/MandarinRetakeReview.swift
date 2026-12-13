import Foundation
import RecorderCore

enum MandarinRetakeReview {
    private struct Packet: Codable, Sendable {
        let text: String
        let timing: [PromptProgress.TimedText]
    }

    static func apply(
        to live: SegmentTimeline, original: URL, script: String, locale: Locale,
        boundaries: AcousticBoundaries, sidecarsAt directory: URL, liveTimingVerified: Bool
    ) async throws -> SegmentTimeline {
        var source = original
        let pcm = directory.appendingPathComponent("speech-\(UUID().uuidString).wav")
        defer { try? FileManager.default.removeItem(at: pcm) }
        if original.pathExtension.lowercased() != "wav",
           (try? await RecordedSpeechPCM.write(from: original, to: pcm)) != nil {
            source = pcm
        }
        var packets = try await transcribe(source, locale: locale)
        let progress = PromptProgress(script: script)
        let journal = directory.appendingPathComponent(EditAnalysis.live.transcriptName)
        var verifiedLive: [PromptProgress.TimedText] = []
        if liveTimingVerified, let data = try? Data(contentsOf: journal),
           let livePackets = try? data.split(separator: 10).map({ try JSONDecoder().decode(Packet.self, from: $0) }) {
            verifiedLive = livePackets.flatMap(\.timing)
            let reconciled = MandarinReviewConsensus.reconcile(
                source: packets.flatMap(\.timing), live: verifiedLive, prompt: progress
            )
            var offset = 0
            packets = packets.map { packet in
                let runs = Array(reconciled[offset..<(offset + packet.timing.count)])
                offset += runs.count
                return runs == packet.timing ? packet : Packet(text: runs.map(\.text).joined(), timing: runs)
            }
        }
        let evidence = progress.mandarinRetakeEvidence(in: packets.flatMap(\.timing), verifiedLive: verifiedLive)
        var reviewed = live.incorporatingMandarinRetakes(evidence.retakes, boundaries: boundaries)
        var checks: [Packet] = []
        for window in evidence.windows {
            try Task.checkCancellation()
            guard let detail = try? await transcribe(source, locale: locale, window: window.audio),
                  let retake = progress.confirmMandarinRetake(window, in: detail.flatMap(\.timing)) else { continue }
            let combined = reviewed.incorporatingMandarinRetakes([retake], boundaries: boundaries)
            if combined.retained != reviewed.retained {
                checks.append(contentsOf: detail)
                reviewed = combined
            }
        }
        if !checks.isEmpty {
            try write(checks, to: directory.appendingPathComponent("source-retake-checks.jsonl"))
        }
        guard reviewed.retained != live.retained else { return live }
        try write(packets, to: directory.appendingPathComponent(EditAnalysis.source.transcriptName))
        return reviewed
    }

    private static func write(_ packets: [Packet], to url: URL) throws {
        var transcript = Data()
        let encoder = JSONEncoder()
        for packet in packets {
            transcript.append(try encoder.encode(packet))
            transcript.append(10)
        }
        try transcript.write(to: url, options: .atomic)
    }


    @MainActor
    private static func transcribe(
        _ original: URL, locale: Locale, window: PromptProgress.CaptureSpan? = nil
    ) async throws -> [Packet] {
        let audio = try await PromptSpeech.sourceAudio(at: original, window: window)
        var packets: [Packet] = []
        try await PromptSpeech.run(locale: locale, audio: audio, reviewingFile: true) { update in
            if case let .transcript(text, true, timing) = update {
                packets.append(Packet(text: text, timing: timing))
            }
        }
        return packets
    }

}
