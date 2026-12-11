import Foundation
import RecorderCore

enum MandarinRetakeReview {
    private struct Packet: Encodable, Sendable {
        let text: String
        let timing: [PromptProgress.TimedText]
    }

    static func apply(
        to live: SegmentTimeline, original: URL, script: String, locale: Locale,
        boundaries: AcousticBoundaries, sidecarsAt directory: URL
    ) async throws -> SegmentTimeline {
        var source = original
        let pcm = directory.appendingPathComponent("speech-\(UUID().uuidString).wav")
        defer { try? FileManager.default.removeItem(at: pcm) }
        if original.pathExtension.lowercased() != "wav",
           (try? await RecordedSpeechPCM.write(from: original, to: pcm)) != nil {
            source = pcm
        }
        let packets = try await transcribe(source, locale: locale)
        let progress = PromptProgress(script: script)
        let evidence = progress.mandarinRetakeEvidence(in: packets.flatMap(\.timing))
        var reviewed = live.incorporatingMandarinRetakes(evidence.retakes, boundaries: boundaries)
        var checks: [Packet] = []
        for window in evidence.windows {
            try Task.checkCancellation()
            guard let detail = try? await transcribe(source, locale: locale, window: window.audio),
                  let retake = progress.confirmMandarinRetake(window, in: detail.flatMap(\.timing)) else { continue }
            let combined = reviewed.incorporatingMandarinRetakes([retake], boundaries: boundaries)
            if combined.appliedCutCount > reviewed.appliedCutCount {
                checks.append(contentsOf: detail)
                reviewed = combined
            }
        }
        if !checks.isEmpty {
            try write(checks, to: directory.appendingPathComponent("source-retake-checks.jsonl"))
        }
        guard reviewed.appliedCutCount > live.appliedCutCount else { return live }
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
