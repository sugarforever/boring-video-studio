import Foundation

/// Source-relative milliseconds. Original media remains the authority for all segments.
public struct SegmentTimeline: Codable, Sendable {
    public struct Replacement: Codable, Sendable {
        public let original: [PromptProgress.CaptureSpan]
        public fileprivate(set) var renditions: [PromptProgress.CaptureSpan]
    }

    public struct Segment: Codable, Sendable {
        public let script: String
        public fileprivate(set) var boundary: PromptProgress.CaptureSpan?
        public fileprivate(set) var cuts: [PromptProgress.CaptureSpan] = []
        public fileprivate(set) var retakes = 0
        public fileprivate(set) var completed = false
        public fileprivate(set) var replacement: Replacement?
        public fileprivate(set) var sentenceReplacements: [Replacement]?
        fileprivate var latestWholeParagraphRetakeStartMs: Int?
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
    public private(set) var pauseCuts: [PromptProgress.CaptureSpan]?

    public var proposedCuts: [PromptProgress.CaptureSpan] {
        timingVerified ? segments.flatMap(\.cuts) : []
    }

    public struct Planner: Sendable {
        public private(set) var timeline: SegmentTimeline
        private struct ParagraphAttempt {
            var nextCue: Int
            var start: Int?
            var end: Int?
            var ranges: [PromptProgress.CaptureSpan] = []
            var interruptedCue: Int?

            mutating func record(startMs: Int?, endMs: Int?) {
                end = endMs
                if start == nil { start = startMs }
            }

            mutating func split(before cue: Int) {
                guard start != nil else { return }
                if let start, let end, end > start {
                    ranges.append(.init(startMs: start, endMs: end))
                } else {
                    nextCue = -1
                }
                start = nil
                end = nil
                interruptedCue = cue
            }

            func finished() -> [PromptProgress.CaptureSpan]? {
                guard let start, let end, end > start else { return nil }
                return ranges + [.init(startMs: start, endMs: end)]
            }
        }

        private let paragraphForCue: [Int]
        private let firstCue: Set<Int>
        private let lastCue: Set<Int>
        private var attempts: [Int: Attempt] = [:]
        private var paragraphs: [Int: ParagraphAttempt] = [:]
        private var originals: [Int: [PromptProgress.CaptureSpan]] = [:]
        private var historical: Int?
        private var historicalSentence: Int?
        private var verifiedHistoricalOpening = true
        private var originalSentences: [Int: PromptProgress.CaptureSpan] = [:]
        private var sentenceReplacements: [Int: Replacement] = [:]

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
                schemaVersion: 2, segments: paragraphs.map { Segment(script: $0.joined(separator: " ")) },
                timingVerified: true, durationMs: nil
            )
        }

        public mutating func consume(_ events: [PromptProgress.Event]) -> Bool {
            var checkpoint = false
            for event in events {
                switch event {
                case let .matched(cue, word, startMs, endMs):
                    match(cue: cue, word: word, startMs: startMs, endMs: endMs)
                case let .changed(cue):
                    attempts[cue, default: Attempt()].changed = true
                case let .retake(cue, abandoned, restart):
                    retake(cue: cue, abandoned: abandoned, restart: restart)
                    checkpoint = true
                case let .phraseRetake(cue, previous, restart):
                    let segment = paragraphForCue[cue]
                    timeline.segments[segment].retakes += 1
                    if attempts[cue]?.changed == false, restart.startMs - previous.endMs >= 100,
                       let cut = Self.cut(
                        start: previous.startMs, end: previous.endMs, restart: restart
                    ) {
                        attempts[cue]?.cuts.append(.init(startMs: cut.startMs, endMs: max(cut.endMs, previous.endMs)))
                    }
                case let .historicalRetake(cue, interrupted, wholeParagraph, verifiedOpening):
                    startHistoricalRetake(cue: cue, interrupted: interrupted, wholeParagraph: wholeParagraph)
                    verifiedHistoricalOpening = verifiedOpening
                    checkpoint = true
                case let .abandonedHistoricalRetake(cue):
                    if historicalSentence == cue {
                        attempts.removeValue(forKey: cue)
                        historicalSentence = nil
                    } else {
                        let segment = paragraphForCue[cue]
                        paragraphs.removeValue(forKey: segment)
                        clearAttempts(for: segment)
                        historical = nil
                        timeline.segments[segment].latestWholeParagraphRetakeStartMs = nil
                    }
                    verifiedHistoricalOpening = true
                    checkpoint = true
                case let .completed(cue, matchedEnding):
                    if complete(cue: cue, matchedEnding: matchedEnding) { checkpoint = true }
                }
            }
            return checkpoint
        }

        private mutating func match(cue: Int, word: Int, startMs: Int?, endMs: Int?) {
            let segment = paragraphForCue[cue]
            if word == 0 {
                if historical == segment, verifiedHistoricalOpening, firstCue.contains(cue) {
                    timeline.segments[segment].latestWholeParagraphRetakeStartMs = startMs
                }
                attempts[cue, default: Attempt()].start = startMs
                if historicalSentence != cue, firstCue.contains(cue), paragraphs[segment] == nil {
                    paragraphs[segment] = ParagraphAttempt(nextCue: startMs == nil ? -1 : cue)
                }
            }
            attempts[cue, default: Attempt()].end = endMs
            guard historicalSentence != cue else { return }
            if paragraphs[segment]?.interruptedCue == cue {
                if startMs == nil { paragraphs[segment]?.nextCue = -1 }
                paragraphs[segment]?.interruptedCue = nil
            }
            paragraphs[segment]?.record(startMs: startMs, endMs: endMs)
            if let ending = endMs,
               let start = timeline.segments[segment].boundary?.startMs ?? paragraphs[segment]?.start ?? startMs,
               ending > start {
                timeline.segments[segment].boundary = .init(startMs: start, endMs: ending)
            }
        }

        private mutating func retake(cue: Int, abandoned: Bool, restart: PromptProgress.CaptureSpan?) {
            let segment = paragraphForCue[cue]
            timeline.segments[segment].retakes += 1
            let old = attempts[cue]
            if abandoned, let old, !old.changed, let start = old.start, let end = old.end,
               let cut = Self.cut(start: start, end: end, restart: restart) {
                attempts[cue] = Attempt(start: restart?.startMs, cuts: old.cuts + [cut])
            } else {
                attempts[cue] = Attempt(start: restart?.startMs)
            }

            if firstCue.contains(cue) {
                // Keep the original slot anchored at the first rendition. Local cuts already
                // remove any verified abandoned opening when its replacement is complete.
                if originals[segment] == nil, historical != segment, abandoned,
                   let paragraph = paragraphs[segment], paragraph.ranges.isEmpty,
                   paragraph.nextCue == cue, attempts[cue]?.cuts.isEmpty == false {
                    return
                }
                paragraphs[segment] = ParagraphAttempt(nextCue: cue)
            }
        }

        private mutating func startHistoricalRetake(cue: Int, interrupted: Int, wholeParagraph: Bool) {
            let target = paragraphForCue[cue]
            if paragraphForCue.indices.contains(interrupted) {
                let source = paragraphForCue[interrupted]
                paragraphs[source]?.split(before: interrupted)
                // A local retry after the interruption must not use a cut spanning the detour.
                attempts[interrupted]?.changed = true
            }
            timeline.segments[target].retakes += 1
            if wholeParagraph {
                timeline.segments[target].latestWholeParagraphRetakeStartMs = nil
                clearAttempts(for: target)
                paragraphs[target] = ParagraphAttempt(nextCue: cue)
                historical = target
            } else {
                attempts.removeValue(forKey: cue)
                historicalSentence = cue
            }
        }

        private mutating func clearAttempts(for segment: Int) {
            for cue in attempts.keys.filter({ paragraphForCue[$0] == segment }) {
                attempts.removeValue(forKey: cue)
            }
        }

        private mutating func complete(cue: Int, matchedEnding: Bool) -> Bool {
            let segment = paragraphForCue[cue]
            let attempt = attempts.removeValue(forKey: cue)
            if let attempt, matchedEnding, attempt.end != nil,
               historical == nil && historicalSentence == nil || verifiedHistoricalOpening {
                timeline.segments[segment].cuts.append(contentsOf: attempt.cuts)
            }
            let span: PromptProgress.CaptureSpan?
            if matchedEnding, let attempt, !attempt.changed,
               let start = attempt.start, let end = attempt.end, start >= 0, end > start {
                span = .init(startMs: start, endMs: end)
            } else {
                span = nil
            }
            if historicalSentence == cue {
                historicalSentence = nil
                defer { verifiedHistoricalOpening = true }
                if verifiedHistoricalOpening, let original = originalSentences[cue], let span,
                   span.startMs >= (sentenceReplacements[cue]?.renditions.last?.endMs ?? original.endMs) {
                    var replacement = sentenceReplacements[cue] ?? Replacement(original: [original], renditions: [])
                    replacement.renditions.append(span)
                    sentenceReplacements[cue] = replacement
                    timeline.segments[segment].sentenceReplacements = sentenceReplacements.keys.sorted()
                        .filter { paragraphForCue[$0] == segment }.compactMap { sentenceReplacements[$0] }
                }
                return true
            }
            if historical == nil, originalSentences[cue] == nil { originalSentences[cue] = span }
            if paragraphs[segment]?.nextCue == cue, matchedEnding,
               attempt?.start != nil, attempt?.end != nil {
                paragraphs[segment]?.nextCue = cue + 1
            } else {
                paragraphs[segment]?.nextCue = -1
            }
            guard lastCue.contains(cue) else { return false }
            timeline.segments[segment].completed = true
            let paragraph = paragraphs.removeValue(forKey: segment)
            if historical == segment {
                historical = nil
                defer { verifiedHistoricalOpening = true }
                if verifiedHistoricalOpening, let original = originals[segment], let paragraph, paragraph.nextCue == cue + 1,
                   let ranges = paragraph.finished(), ranges.count == 1, let rendition = ranges.first,
                   let originalEnd = original.last?.endMs, rendition.startMs >= originalEnd,
                   (timeline.segments[segment].replacement?.renditions.last?.endMs ?? 0) <= rendition.startMs {
                    var replacement = timeline.segments[segment].replacement ?? Replacement(original: original, renditions: [])
                    replacement.renditions.append(rendition)
                    timeline.segments[segment].replacement = replacement
                }
            } else if originals[segment] == nil, let paragraph, paragraph.nextCue == cue + 1 {
                originals[segment] = paragraph.finished()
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
        guard let durationMs, !retained.isEmpty else { return 0 }
        var end = 0
        var gaps = 0
        for span in retained.sorted(by: { $0.startMs < $1.startMs }) {
            if span.startMs > end { gaps += 1 }
            end = max(end, span.endMs)
        }
        return gaps + (end < durationMs ? 1 : 0)
    }

    public var needsParagraphReview: Bool {
        timingVerified && segments.contains {
            $0.latestWholeParagraphRetakeStartMs != nil && $0.replacement == nil &&
                ($0.sentenceReplacements?.isEmpty ?? true)
        }
    }

    /// The file recognizer may recover a word missed during live capture. Add a
    /// paragraph only when both passes place the retake at the same occurrence.
    public func incorporatingVerifiedParagraphs(from source: SegmentTimeline) -> SegmentTimeline {
        guard timingVerified, source.timingVerified, durationMs == source.durationMs,
              segments.map(\.script) == source.segments.map(\.script) else { return self }
        var result = self
        for index in segments.indices {
            let segment = segments[index]
            guard let start = segment.latestWholeParagraphRetakeStartMs, segment.replacement == nil,
                  segment.sentenceReplacements?.isEmpty ?? true,
                  let replacement = source.segments[index].replacement,
                  let rendition = replacement.renditions.last,
                  abs(rendition.startMs - start) <= 450 else { continue }
            var candidate = result
            candidate.segments[index].replacement = replacement
            candidate.retained = candidate.retainedSpans()
            if candidate.appliedCutCount > result.appliedCutCount { result = candidate }
        }
        return result
    }

    public func incorporatingMandarinRetakes(
        _ retakes: [PromptProgress.MandarinRetake], boundaries: AcousticBoundaries
    ) -> SegmentTimeline {
        guard let durationMs else { return self }
        var result = self
        if !timingVerified {
            result = SegmentTimeline(
                schemaVersion: schemaVersion, segments: segments.map { Segment(script: $0.script) },
                timingVerified: true, durationMs: durationMs, retained: retained
            )
        }
        let moved = result.segments.flatMap { segment in
            ([segment.replacement].compactMap { $0 } + (segment.sentenceReplacements ?? []))
                .flatMap { $0.original + $0.renditions }
        }
        func overlaps(_ first: PromptProgress.CaptureSpan, _ second: PromptProgress.CaptureSpan) -> Bool {
            first.startMs < second.endMs && second.startMs < first.endMs
        }
        for retake in retakes {
            guard result.segments.indices.contains(retake.paragraph),
                  let cut = boundaries.verifiedAdjacentRetake(retake), cut.endMs <= durationMs,
                  !moved.contains(where: { overlaps(cut, $0) }),
                  !result.proposedCuts.contains(where: { overlaps(cut, $0) }) else { continue }
            result.segments[retake.paragraph].cuts.append(cut)
        }
        result.retained = result.retainedSpans()
        return result.appliedCutCount > appliedCutCount ? result : self
    }

    public func verifyingSplices(with boundaries: AcousticBoundaries?) -> SegmentTimeline {
        guard timingVerified, appliedCutCount > 0 else { return self }
        var result = self
        func verified(_ replacement: Replacement) -> Replacement? {
            guard let boundaries else { return nil }
            let original = replacement.original.compactMap(boundaries.retainedSpeech)
            let renditions = replacement.renditions.compactMap(boundaries.retainedSpeech)
            guard original.count == replacement.original.count,
                  renditions.count == replacement.renditions.count else { return nil }
            return Replacement(original: original, renditions: renditions)
        }
        for index in result.segments.indices {
            let segment = result.segments[index]
            result.segments[index].cuts = segment.cuts.compactMap { boundaries?.removedSpeech($0) }
            result.segments[index].replacement = segment.replacement.flatMap(verified)
            result.segments[index].sentenceReplacements = segment.sentenceReplacements?.compactMap(verified)
        }
        result.retained = result.retainedSpans()
        return result
    }

    /// Shortens quiet parts of the assembled playback, then maps the cuts
    /// back to the original file clock for export and handoff.
    public func shorteningPauses(
        with boundaries: AcousticBoundaries, speech: [PromptProgress.CaptureSpan]
    ) -> SegmentTimeline {
        guard pauseCuts == nil else { return self }
        let trimmed = PauseTrimming.trim(retained, quiet: boundaries.quietWindows, speech: speech)
        guard !trimmed.removed.isEmpty else { return self }
        var result = self
        result.retained = trimmed.kept
        result.pauseCuts = trimmed.removed
        return result
    }

    /// Replaces each original slot in source order. The inserted source ranges
    /// are then omitted from their later positions in the continuous recording.
    private func retainedSpans() -> [PromptProgress.CaptureSpan] {
        guard let durationMs, durationMs > 0 else { return [] }
        let full = PromptProgress.CaptureSpan(startMs: 0, endMs: durationMs)
        guard timingVerified else { return [full] }

        typealias Span = PromptProgress.CaptureSpan
        let cuts = proposedCuts.filter { $0.startMs >= 0 && $0.endMs <= durationMs && $0.endMs > $0.startMs }
            .sorted { $0.startMs < $1.startMs }
        let replacements = segments.flatMap { segment in
            if let paragraph = segment.replacement { return [paragraph] }
            return segment.sentenceReplacements ?? []
        }
        let valid = replacements.filter { replacement in
            var end = 0
            return !replacement.original.isEmpty && !replacement.renditions.isEmpty &&
                (replacement.original + replacement.renditions).allSatisfy { span in
                    defer { end = span.endMs }
                    return span.startMs >= end && span.endMs <= durationMs && span.endMs > span.startMs
                }
        }
        let claims = valid.enumerated().flatMap { index, replacement in
            (replacement.original + replacement.renditions).map { (span: $0, owner: index) }
        }.sorted { $0.span.startMs < $1.span.startMs }
        var conflicted = Set<Int>()
        var active: [(span: Span, owner: Int)] = []
        for claim in claims {
            active.removeAll { $0.span.endMs <= claim.span.startMs }
            for overlap in active where overlap.owner != claim.owner {
                conflicted.insert(overlap.owner)
                conflicted.insert(claim.owner)
            }
            active.append(claim)
        }

        var inserts: [Int: Span] = [:]
        var accepted = Set<Int>()
        for (index, replacement) in valid.enumerated() where !conflicted.contains(index) {
            guard let first = replacement.original.first, let selected = replacement.renditions.last,
                  !subtract(cuts, from: selected).isEmpty else { continue }
            inserts[first.startMs] = selected
            accepted.insert(index)
        }
        var retained: [Span] = []
        var cursor = 0
        for claim in claims where accepted.contains(claim.owner) {
            let span = claim.span
            if span.startMs > cursor {
                retained += subtract(cuts, from: .init(startMs: cursor, endMs: span.startMs))
            }
            if let insert = inserts[span.startMs] { retained += subtract(cuts, from: insert) }
            cursor = span.endMs
        }
        if cursor < durationMs {
            retained += subtract(cuts, from: .init(startMs: cursor, endMs: durationMs))
        }
        return retained.isEmpty ? [full] : retained
    }

    private func subtract(
        _ cuts: [PromptProgress.CaptureSpan], from span: PromptProgress.CaptureSpan
    ) -> [PromptProgress.CaptureSpan] {
        var kept: [PromptProgress.CaptureSpan] = []
        var cursor = span.startMs
        for cut in cuts where cut.endMs > cursor && cut.startMs < span.endMs {
            if cut.startMs > cursor { kept.append(.init(startMs: cursor, endMs: cut.startMs)) }
            cursor = min(span.endMs, max(cursor, cut.endMs))
        }
        if cursor < span.endMs { kept.append(.init(startMs: cursor, endMs: span.endMs)) }
        return kept
    }
}
