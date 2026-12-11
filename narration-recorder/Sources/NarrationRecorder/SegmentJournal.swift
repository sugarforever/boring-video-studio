import Foundation
import RecorderCore

/// Journals stable transcript packets in capture order. The worker plans edits while capture continues.
final class SegmentJournal: @unchecked Sendable {
    private struct TranscriptPacket: Codable {
        let text: String
        let timing: [PromptProgress.TimedText]
    }

    private let queue = DispatchQueue(label: "NarrationRecorder.segments", qos: .utility)
    private let directory: URL
    private let analysis: EditAnalysis
    private var planner: SegmentTimeline.Planner
    private var transcript: FileHandle?
    private var failure: (any Error)?

    init(directory: URL, cues: [PromptProgress.Cue], analysis: EditAnalysis = .live) {
        self.directory = directory
        self.analysis = analysis
        planner = SegmentTimeline.Planner(cues: cues)
    }

    func append(text: String, timing: [PromptProgress.TimedText], events: [PromptProgress.Event]) {
        queue.async {
            guard self.failure == nil else { return }
            do {
                if self.transcript == nil {
                    let path = self.directory.appendingPathComponent(self.analysis.transcriptName)
                    try Data().write(to: path, options: .withoutOverwriting)
                    self.transcript = try FileHandle(forWritingTo: path)
                }
                var packet = try JSONEncoder().encode(TranscriptPacket(text: text, timing: timing))
                packet.append(10)
                try self.transcript?.write(contentsOf: packet)
                if self.planner.consume(events) {
                    try self.transcript?.synchronize()
                    try self.write(self.planner.timeline)
                }
            } catch {
                self.failure = error
            }
        }
    }

    func finish(durationMs: Int, sourceTiming: Bool) async throws -> SegmentTimeline {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                continuation.resume(with: Result {
                    defer {
                        try? self.transcript?.close()
                        self.transcript = nil
                    }
                    if let failure = self.failure { throw failure }
                    if !sourceTiming { self.planner.invalidateTiming() }
                    let timeline = self.planner.finish(durationMs: durationMs)
                    try self.transcript?.synchronize()
                    try self.write(timeline)
                    return timeline
                })
            }
        }
    }

    private func write(_ timeline: SegmentTimeline) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(timeline).write(
            to: directory.appendingPathComponent(analysis.timelineName), options: .atomic
        )
    }
}
