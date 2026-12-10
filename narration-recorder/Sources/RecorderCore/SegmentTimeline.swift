import Foundation

/// Source-relative milliseconds. Original media remains the authority for all segments.
public struct SegmentTimeline: Codable, Sendable {
    public struct Segment: Codable, Sendable {
        public let script: String
        public fileprivate(set) var boundary: PromptProgress.CaptureSpan?
        public fileprivate(set) var cuts: [PromptProgress.CaptureSpan] = []
        public fileprivate(set) var retakes = 0
        public fileprivate(set) var completed = false
    }

    private struct Attempt {
        var start: Int?
        var end: Int?
        var changed = false
        var cuts: [PromptProgress.CaptureSpan] = []
    }

    public let schemaVersion: Int
    public private(set) var segments: [Segment]
    public private(set) var timingVerified: Bool
    public private(set) var durationMs: Int?
    public private(set) var retained: [PromptProgress.CaptureSpan] = []

    public var proposedCuts: [PromptProgress.CaptureSpan] {
        timingVerified ? segments.flatMap(\.cuts) : []
    }

    public struct Planner: Sendable {
        public private(set) var timeline: SegmentTimeline
        private struct ParagraphAttempt {
            let start: Int?
            var nextCue: Int
            var clean = true
            var provisionalCut: PromptProgress.CaptureSpan?
        }

        private let paragraphForCue: [Int]
        private let firstCue: Set<Int>
        private let lastCue: Set<Int>
        private var attempts: [Int: Attempt] = [:]
        private var paragraphs: [Int: ParagraphAttempt] = [:]
        private var lastCompleted: (segment: Int, span: PromptProgress.CaptureSpan)?

        public init(cues: [PromptProgress.Cue]) {
            var paragraphs: [[String]] = []
            var paragraphForCue: [Int] = []
            var endings: Set<Int> = []
            var beginnings: Set<Int> = []
            for (index, cue) in cues.enumerated() {
                if cue.startsParagraph || paragraphs.isEmpty {
                    if index > 0 { endings.insert(index - 1) }
                    beginnings.insert(index)
                    paragraphs.append([])
                }
                paragraphs[paragraphs.count - 1].append(cue.text)
                paragraphForCue.append(paragraphs.count - 1)
            }
            if !cues.isEmpty { endings.insert(cues.count - 1) }
            self.paragraphForCue = paragraphForCue
            firstCue = beginnings
            lastCue = endings
            timeline = SegmentTimeline(
                schemaVersion: 1, segments: paragraphs.map { Segment(script: $0.joined(separator: " ")) },
                timingVerified: true, durationMs: nil
            )
        }

        public mutating func consume(_ events: [PromptProgress.Event]) -> Bool {
            var checkpoint = false
            for event in events {
                switch event {
                case let .matched(cue, word, span):
                    match(cue: cue, word: word, span: span)
                case let .changed(cue):
                    attempts[cue, default: Attempt()].changed = true
                    paragraphs[paragraphForCue[cue]]?.clean = false
                    lastCompleted = nil
                case let .retake(cue, abandoned, restart):
                    retake(cue: cue, abandoned: abandoned, restart: restart)
                    checkpoint = true
                case let .completed(cue, matchedEnding):
                    if complete(cue: cue, matchedEnding: matchedEnding) { checkpoint = true }
                }
            }
            return checkpoint
        }

        private mutating func match(cue: Int, word: Int, span: PromptProgress.CaptureSpan?) {
            lastCompleted = nil
            let segment = paragraphForCue[cue]
            let valid = span.flatMap { $0.startMs >= 0 && $0.endMs > $0.startMs ? $0 : nil }
            if word == 0 {
                attempts[cue, default: Attempt()].start = valid?.startMs
                if firstCue.contains(cue), paragraphs[segment] == nil {
                    paragraphs[segment] = ParagraphAttempt(start: valid?.startMs, nextCue: cue)
                }
            }
            attempts[cue, default: Attempt()].end = valid?.endMs
            if let valid {
                let start = timeline.segments[segment].boundary?.startMs ?? valid.startMs
                timeline.segments[segment].boundary = .init(startMs: start, endMs: valid.endMs)
            }
        }

        private mutating func retake(cue: Int, abandoned: Bool, restart: PromptProgress.CaptureSpan?) {
            let segment = paragraphForCue[cue]
            timeline.segments[segment].retakes += 1
            let old = attempts[cue]
            let oldParagraph = paragraphs[segment]
            if abandoned, let old, !old.changed, let start = old.start, let end = old.end,
               let cut = Self.cut(start: start, end: end, restart: restart) {
                attempts[cue] = Attempt(start: restart?.startMs, cuts: old.cuts + [cut])
            } else {
                attempts[cue] = Attempt(start: restart?.startMs)
            }

            if firstCue.contains(cue) {
                var cut = oldParagraph?.provisionalCut
                if let completed = lastCompleted, completed.segment == segment {
                    cut = Self.cut(start: completed.span.startMs, end: completed.span.endMs, restart: restart)
                }
                paragraphs[segment] = ParagraphAttempt(start: restart?.startMs, nextCue: cue, provisionalCut: cut)
                timeline.segments[segment].completed = false
            }
            lastCompleted = nil
        }

        private mutating func complete(cue: Int, matchedEnding: Bool) -> Bool {
            let segment = paragraphForCue[cue]
            let attempt = attempts.removeValue(forKey: cue)
            if let attempt, matchedEnding, attempt.end != nil {
                timeline.segments[segment].cuts.append(contentsOf: attempt.cuts)
            }
            if paragraphs[segment]?.nextCue == cue, matchedEnding, attempt?.start != nil, attempt?.end != nil {
                paragraphs[segment]?.nextCue = cue + 1
            } else {
                paragraphs[segment]?.clean = false
            }
            guard lastCue.contains(cue) else { return false }
            timeline.segments[segment].completed = true
            if let paragraph = paragraphs.removeValue(forKey: segment),
               paragraph.nextCue == cue + 1, let start = paragraph.start, let end = attempt?.end {
                if let cut = paragraph.provisionalCut { timeline.segments[segment].cuts.append(cut) }
                if paragraph.clean { lastCompleted = (segment, .init(startMs: start, endMs: end)) }
            }
            return true
        }

        private static func cut(
            start: Int, end: Int, restart: PromptProgress.CaptureSpan?
        ) -> PromptProgress.CaptureSpan? {
            guard let restart, end - start >= 300, restart.startMs >= end,
                  restart.startMs - end < 2000, restart.startMs - 80 > start
            else { return nil }
            // Keep the entire preceding utterance and a small lead-in on the replacement.
            return .init(startMs: start, endMs: restart.startMs - 80)
        }

        public mutating func invalidateTiming() {
            timeline.timingVerified = false
        }

        public mutating func finish(durationMs: Int) -> SegmentTimeline {
            timeline.durationMs = durationMs
            if timeline.segments.contains(where: { ($0.boundary?.endMs ?? 0) > durationMs + 50 }) {
                invalidateTiming()
            }
            timeline.retained = timeline.retainedSpans()
            return timeline
        }
    }
}

extension SegmentTimeline {
    public var appliedCutCount: Int {
        let kept = retained
        guard let durationMs, let first = kept.first, let last = kept.last else { return 0 }
        return kept.count - 1 + (first.startMs > 0 ? 1 : 0) + (last.endMs < durationMs ? 1 : 0)
    }

    /// Merges overlapping exclusions and returns the intervals to stitch in source order.
    private func retainedSpans() -> [PromptProgress.CaptureSpan] {
        guard let durationMs, durationMs > 0 else { return [] }
        var keep: [PromptProgress.CaptureSpan] = []
        var cursor = 0
        for cut in proposedCuts.sorted(by: { $0.startMs < $1.startMs }) {
            guard cut.startMs >= 0, cut.endMs <= durationMs, cut.endMs > cut.startMs else { continue }
            if cut.startMs > cursor { keep.append(.init(startMs: cursor, endMs: cut.startMs)) }
            cursor = max(cursor, cut.endMs)
        }
        if cursor < durationMs { keep.append(.init(startMs: cursor, endMs: durationMs)) }
        return keep.isEmpty ? [.init(startMs: 0, endMs: durationMs)] : keep
    }
}
