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
        let packets = try await transcribe(original, locale: locale)
        let progress = PromptProgress(script: script)
        let retakes = progress.adjacentMandarinRetakes(in: packets.flatMap(\.timing))
        let reviewed = live.incorporatingMandarinRetakes(retakes, boundaries: boundaries)
        guard reviewed.appliedCutCount > live.appliedCutCount else { return live }

        var transcript = Data()
        let encoder = JSONEncoder()
        for packet in packets {
            transcript.append(try encoder.encode(packet))
            transcript.append(10)
        }
        try transcript.write(to: directory.appendingPathComponent(EditAnalysis.source.transcriptName), options: .atomic)
        return reviewed
    }

    @MainActor
    private static func transcribe(_ original: URL, locale: Locale) async throws -> [Packet] {
        let audio = try await PromptSpeech.sourceAudio(at: original)
        var packets: [Packet] = []
        try await PromptSpeech.run(locale: locale, audio: audio, reviewingFile: true) { update in
            if case let .transcript(text, true, timing) = update {
                packets.append(Packet(text: text, timing: timing))
            }
        }
        return packets
    }

}
