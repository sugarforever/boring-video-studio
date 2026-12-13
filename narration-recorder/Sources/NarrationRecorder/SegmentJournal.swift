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
    private let starts: [Int]
    private var passes: [Int: SegmentTimeline.ParagraphPass] = [:]
    var settledPasses: [Int: SegmentTimeline.ParagraphPass] { queue.sync { passes } }
    private var workers: [Int: Task<Void, Never>] = [:]
    private var versions: [Int: Int] = [:]
    private var planner: SegmentTimeline.Planner
    private var transcript: FileHandle?
    // Serialized on queue along with transcript and checkpoint writes.
    private var lastRevision = 0
    private var sealed = false
    private var failure: (any Error)?
    private var finalText = ""
    private var spans: [PromptProgress.CaptureSpan] = []
    var cachedSpeech: [PromptProgress.CaptureSpan] { queue.sync { spans } }
    private var allPacketsTimed = true

    /// Only skip source recognition for an exact, complete single pass.
    /// Any uncertain or repeated material still gets the independent file review.
    func matchesSingleReading(of script: String, timeline: SegmentTimeline) -> Bool {
        queue.sync {
            guard allPacketsTimed, timeline.timingVerified, !finalText.isEmpty,
                  timeline.segments.allSatisfy({ $0.completed && $0.retakes == 0 && $0.boundary != nil }) else {
                return false
            }
            return finalText == script.filter { $0.isLetter || $0.isNumber }
        }
    }

    private func cachePacket(_ text: String, timing: [PromptProgress.TimedText]) {
        spans.append(contentsOf: Self.speechSpans(in: timing))
        finalText.append(contentsOf: text.filter { $0.isLetter || $0.isNumber })
        if timing.isEmpty || timing.contains(where: {
            $0.span == nil && $0.text.contains { $0.isLetter || $0.isNumber }
        }) { allPacketsTimed = false }
    }

    init(directory: URL, cues: [PromptProgress.Cue], analysis: EditAnalysis = .live) {
        self.directory = directory
        self.analysis = analysis
        starts = cues.indices.filter { cues[$0].startsParagraph }
        planner = SegmentTimeline.Planner(cues: cues)
    }

    /// Rebuild the planner from durable final packets before scheduling new work.
    func restore(script: String) throws {
        let url = directory.appendingPathComponent(analysis.transcriptName)
        guard FileManager.default.fileExists(atPath: url.path) else {
            planner.invalidateTiming()
            return
        }
        let bytes = try Data(contentsOf: url)
        var progress = PromptProgress(script: script)
        let decoder = JSONDecoder()
        for line in bytes.split(separator: 10) {
            guard let packet = try? decoder.decode(TranscriptPacket.self, from: line) else {
                planner.invalidateTiming()
                return
            }
            cachePacket(packet.text, timing: packet.timing)
            progress.receive(packet.text, isFinal: true, timing: packet.timing)
            _ = planner.consume(progress.events)
        }
    }

    func append(
        text: String, timing: [PromptProgress.TimedText], events: [PromptProgress.Event], revision: Int? = nil,
        history: PromptAudioHistory? = nil,
        status: (@MainActor @Sendable (Int, Int, ParagraphState) -> Void)? = nil
    ) {
        queue.async {
            guard !self.sealed, self.failure == nil else { return }
            if let revision {
                guard revision > self.lastRevision else { return }
                self.lastRevision = revision
            }
            do {
                if self.transcript == nil {
                    let path = self.directory.appendingPathComponent(self.analysis.transcriptName)
                    try Data().write(to: path, options: .withoutOverwriting)
                    self.transcript = try FileHandle(forWritingTo: path)
                }
                self.cachePacket(text, timing: timing)
                var packet = try JSONEncoder().encode(TranscriptPacket(text: text, timing: timing))
                packet.append(10)
                try self.transcript?.write(contentsOf: packet)
                var changed = false
                var updates: [Int: Bool] = [:]
                for event in events {
                    let checkpoint = self.planner.consume([event])
                    changed = changed || checkpoint
                    guard checkpoint else { continue }
                    switch event {
                    case let .completed(cue, _), let .abandonedHistoricalRetake(cue):
                        if let i = self.starts.lastIndex(where: { $0 <= cue }) { updates[i] = true }
                    case let .retake(cue, _, _), let .historicalRetake(cue, _, _, _), let .phraseRetake(cue, _, _, _):
                        if let i = self.starts.lastIndex(where: { $0 <= cue }) { updates[i] = false }
                    default: break
                    }
                }
                if changed {
                    try self.transcript?.synchronize()
                    try self.write(self.planner.timeline)
                    if let history, let status, let revision {
                        for (index, finished) in updates {
                            self.schedule(index, finished: finished, revision: revision, history: history, status: status)
                        }
                    }
                }
            } catch {
                self.failure = error
            }
        }
    }

    private func schedule(_ index: Int, finished: Bool, revision: Int, history: PromptAudioHistory,
                          status: @escaping @MainActor @Sendable (Int, Int, ParagraphState) -> Void) {
        passes[index] = nil
        workers[index]?.cancel()
        versions[index] = revision
        let url = directory.appendingPathComponent("paragraph-\(index).json")
        try? FileManager.default.removeItem(at: url)
        let cue = starts[index]
        workers[index] = Task.detached(priority: .utility) { [planner, spans, weak self] in
            guard !Task.isCancelled else { return }
            await status(cue, revision, finished ? .editing : .retaking)
            guard finished, !Task.isCancelled else { return }
            let energy = await history.completedEnergy()
            let draft = energy.flatMap {
                ParagraphDraft.make(planner: planner, index: index, revision: revision, energy: $0, speech: spans)
            }
            guard !Task.isCancelled, let self else { return }
            self.queue.async {
                guard !self.sealed, self.versions[index] == revision else { return }
                self.passes[index] = draft?.pass
                let saved = draft.flatMap { try? JSONEncoder().encode($0).write(to: url, options: .atomic) } != nil
                Task { @MainActor in status(cue, revision, saved ? .ready : .review) }
            }
        }
    }

    func finish(durationMs: Int, sourceTiming: Bool) async throws -> SegmentTimeline {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                self.sealed = true
                self.workers.values.forEach { $0.cancel() }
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

    static func speechSpans(at transcript: URL) throws -> [PromptProgress.CaptureSpan] {
        let text = try String(contentsOf: transcript, encoding: .utf8)
        let decoder = JSONDecoder()
        return try text.split(separator: "\n").flatMap { line in
            let packet = try decoder.decode(TranscriptPacket.self, from: Data(line.utf8))
            return speechSpans(in: packet.timing)
        }
    }

    private static func speechSpans(in timing: [PromptProgress.TimedText]) -> [PromptProgress.CaptureSpan] {
        timing.compactMap { run in
            guard run.text.contains(where: { $0.isLetter || $0.isNumber }),
                  let span = run.span, span.startMs >= 0, span.endMs > span.startMs
            else { return nil }
            return span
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
