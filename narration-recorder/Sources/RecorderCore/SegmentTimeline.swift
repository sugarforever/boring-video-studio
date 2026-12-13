import Foundation

/// Source-relative milliseconds. Original media remains the authority for all segments.
public struct SegmentTimeline: Codable, Sendable {
    public struct Replacement: Codable, Equatable, Sendable {
        public let original: [PromptProgress.CaptureSpan]
        public fileprivate(set) var renditions: [PromptProgress.CaptureSpan]
    }

    /// Evidence is kept even when the audio is left in place for manual review.
    public struct Reading: Codable, Equatable, Sendable {
        public enum Decision: String, Codable, Sendable {
            case original, incomplete, unverifiedOpening, missingTiming, unsafeSplice
            case selected, superseded, conflict, sourceConfirmed
        }
        public let number: Int
        public let firstCue: Int
        public let lastCue: Int
        public let interruptedCue: Int?
        public let wholeParagraph: Bool
        public let verifiedOpening: Bool
        public let matchedEnding: Bool
        public let source: [PromptProgress.CaptureSpan]
        public fileprivate(set) var decision: Decision
    }

    fileprivate struct PhraseJoin: Codable, Equatable, Sendable {
        let proposed: PromptProgress.CaptureSpan
        let firstWordEnd: Int?
        let restart: PromptProgress.CaptureSpan
    }

    public struct Segment: Codable, Equatable, Sendable {
        fileprivate var phraseJoins: [PhraseJoin]?
        public let script: String
        public fileprivate(set) var boundary: PromptProgress.CaptureSpan?
        public fileprivate(set) var cuts: [PromptProgress.CaptureSpan] = []
        public fileprivate(set) var retakes = 0
        public fileprivate(set) var completed = false
        public fileprivate(set) var replacement: Replacement?
        public fileprivate(set) var sentenceReplacements: [Replacement]?
        public fileprivate(set) var readings: [Reading]?
        fileprivate var latestWholeParagraphRetakeStartMs: Int?
        fileprivate var latestOpeningWordEndMs: Int?

        fileprivate mutating func record(
            from first: Int, through last: Int, interrupted: Int?, wholeParagraph: Bool,
            verifiedOpening: Bool, matchedEnding: Bool, source: [PromptProgress.CaptureSpan], decision: Reading.Decision
        ) {
            if readings == nil { readings = [] }
            if decision == .selected, let previous = readings?.lastIndex(where: {
                $0.firstCue == first && $0.wholeParagraph == wholeParagraph && $0.decision == .selected
            }) {
                readings?[previous].decision = .superseded
            }
            let number = (readings?.count ?? 0) + 1
            readings?.append(Reading(number: number, firstCue: first, lastCue: last, interruptedCue: interrupted,
                                     wholeParagraph: wholeParagraph, verifiedOpening: verifiedOpening,
                                     matchedEnding: matchedEnding, source: source, decision: decision))
        }
    }

    private struct Attempt {
        var start: Int?
        var end: Int?
        var changed = false
        var interrupted = false
        var cuts: [PromptProgress.CaptureSpan] = []
    }

    public let schemaVersion: Int
    public private(set) var segments: [Segment]
    public private(set) var timingVerified: Bool
    public private(set) var durationMs: Int?
    public private(set) var retained: [PromptProgress.CaptureSpan] = [] {
        didSet { playbackMap = playbackIntervals }
    }
    public private(set) var playbackMap: [PlaybackInterval]?
    private(set) var captionSilences: [PromptProgress.CaptureSpan]?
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
        private let paragraphStarts: [Int]
        private let lastCue: Set<Int>
        private var attempts: [Int: Attempt] = [:]
        private var paragraphs: [Int: ParagraphAttempt] = [:]
        private var originals: [Int: [PromptProgress.CaptureSpan]] = [:]
        private var historical: Int?
        private var historicalSentence: Int?
        private var verifiedHistoricalOpening = true
        private var detour: (start: Int, last: Int, interrupted: Int)?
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
            paragraphStarts = beginnings.sorted()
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
                case let .phraseRetake(cue, previous, restart, firstWordEnd):
                    let segment = paragraphForCue[cue]
                    timeline.segments[segment].retakes += 1
                    if attempts[cue]?.changed == false,
                       let cut = Self.cut(
                        start: previous.startMs, end: previous.endMs, restart: restart
                    ) {
                        attempts[cue]?.cuts.append(cut)
                        if timeline.segments[segment].phraseJoins == nil { timeline.segments[segment].phraseJoins = [] }
                        timeline.segments[segment].phraseJoins?.append(
                            PhraseJoin(proposed: cut, firstWordEnd: firstWordEnd, restart: restart)
                        )
                    }
                case let .historicalRetake(cue, interrupted, wholeParagraph, verifiedOpening):
                    startHistoricalRetake(cue: cue, interrupted: interrupted, wholeParagraph: wholeParagraph)
                    verifiedHistoricalOpening = verifiedOpening
                    checkpoint = true
                case let .abandonedHistoricalRetake(cue):
                    recordAbandonedDetour()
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
            if detour != nil { detour?.last = cue }
            if word == 0 {
                if historical == segment, verifiedHistoricalOpening, firstCue.contains(cue) {
                    timeline.segments[segment].latestWholeParagraphRetakeStartMs = startMs
                    timeline.segments[segment].latestOpeningWordEndMs = endMs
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
            if let start = old?.start, let end = old?.end, start < end {
                timeline.segments[segment].record(
                    from: cue, through: cue, interrupted: nil, wholeParagraph: false,
                    verifiedOpening: true, matchedEnding: false, source: [.init(startMs: start, endMs: end)],
                    decision: .incomplete
                )
            }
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
            detour = (cue, cue, interrupted)
            if paragraphForCue.indices.contains(interrupted) {
                let source = paragraphForCue[interrupted]
                paragraphs[source]?.split(before: interrupted)
                // A local retry after the interruption must not use a cut spanning the detour.
                attempts[interrupted]?.changed = true
                attempts[interrupted]?.interrupted = true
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

        private mutating func recordAbandonedDetour() {
            guard let detour else { return }
            let segment = paragraphForCue[detour.start]
            var spans = paragraphs[segment]?.finished() ?? []
            if historicalSentence != nil {
                if let attempt = attempts[detour.start], let start = attempt.start, let end = attempt.end, start < end {
                    spans = [.init(startMs: start, endMs: end)]
                } else {
                    spans = []
                }
            }
            timeline.segments[segment].record(
                from: detour.start, through: detour.last, interrupted: detour.interrupted,
                wholeParagraph: historicalSentence == nil, verifiedOpening: verifiedHistoricalOpening,
                matchedEnding: false, source: spans, decision: .incomplete
            )
            self.detour = nil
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
            if matchedEnding, let attempt, !attempt.interrupted,
               let start = attempt.start, let end = attempt.end, start >= 0, end > start {
                span = .init(startMs: start, endMs: end)
            } else {
                span = nil
            }
            if historicalSentence == cue {
                historicalSentence = nil
                defer { verifiedHistoricalOpening = true }
                var decision: Reading.Decision = verifiedHistoricalOpening ? .missingTiming : .unverifiedOpening
                if !matchedEnding { decision = .incomplete }
                if verifiedHistoricalOpening, let original = originalSentences[cue], let span,
                   span.startMs >= (sentenceReplacements[cue]?.renditions.last?.endMs ?? original.endMs) {
                    var replacement = sentenceReplacements[cue] ?? Replacement(original: [original], renditions: [])
                    replacement.renditions.append(span)
                    decision = .selected
                    sentenceReplacements[cue] = replacement
                    timeline.segments[segment].sentenceReplacements = sentenceReplacements.keys.sorted()
                        .filter { paragraphForCue[$0] == segment }.compactMap { sentenceReplacements[$0] }
                }
                timeline.segments[segment].record(
                    from: cue, through: cue, interrupted: detour?.interrupted, wholeParagraph: false,
                    verifiedOpening: verifiedHistoricalOpening, matchedEnding: matchedEnding,
                    source: span.map { [$0] } ?? [], decision: decision
                )
                detour = nil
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
            let first = detour?.start ?? paragraphStarts[segment]
            let spans = paragraph?.finished() ?? []
            if historical == segment {
                historical = nil
                var decision: Reading.Decision = verifiedHistoricalOpening ? .missingTiming : .unverifiedOpening
                if !matchedEnding { decision = .incomplete }
                defer { verifiedHistoricalOpening = true }
                if verifiedHistoricalOpening, let original = originals[segment], let paragraph, paragraph.nextCue == cue + 1,
                   let ranges = paragraph.finished(), ranges.count == 1, let rendition = ranges.first,
                   let originalEnd = original.last?.endMs, rendition.startMs >= originalEnd,
                   (timeline.segments[segment].replacement?.renditions.last?.endMs ?? 0) <= rendition.startMs {
                    var replacement = timeline.segments[segment].replacement ?? Replacement(original: original, renditions: [])
                    replacement.renditions.append(rendition)
                    timeline.segments[segment].replacement = replacement
                    decision = .selected
                }
                timeline.segments[segment].record(
                    from: first, through: cue, interrupted: detour?.interrupted, wholeParagraph: true,
                    verifiedOpening: verifiedHistoricalOpening, matchedEnding: matchedEnding,
                    source: spans, decision: decision
                )
                detour = nil
            } else if originals[segment] == nil {
                if let paragraph, paragraph.nextCue == cue + 1 { originals[segment] = paragraph.finished() }
                timeline.segments[segment].record(
                    from: first, through: cue, interrupted: nil, wholeParagraph: true,
                    verifiedOpening: paragraph?.start != nil, matchedEnding: matchedEnding,
                    source: spans, decision: originals[segment] == nil ? .missingTiming : .original
                )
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
            recordAbandonedDetour()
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

    /// A file recognizer can assign the preceding utterance's tail and a whole
    /// pause to the first word. Only move that hint across a measured pause
    /// when both passes independently identify the same completed detour.
    public func incorporatingVerifiedParagraphs(
        from source: SegmentTimeline, confirmingWith boundaries: AcousticBoundaries
    ) -> SegmentTimeline {
        guard timingVerified, source.timingVerified, durationMs == source.durationMs,
              segments.map(\.script) == source.segments.map(\.script) else { return self }
        var reviewed = source
        for index in segments.indices {
            let live = segments[index], file = source.segments[index]
            guard let anchor = live.latestWholeParagraphRetakeStartMs,
                  var replacement = file.replacement, let raw = replacement.renditions.last,
                  raw.startMs == file.latestWholeParagraphRetakeStartMs,
                  raw.startMs < anchor - 450, let wordEnd = file.latestOpeningWordEndMs,
                  let a = live.readings?.last, let b = file.readings?.last,
                  a.wholeParagraph, b.wholeParagraph, a.verifiedOpening, b.verifiedOpening,
                  a.matchedEnding, b.matchedEnding, a.interruptedCue != nil,
                  a.interruptedCue == b.interruptedCue, a.lastCue == b.lastCue,
                  a.source.first?.startMs == anchor, let end = a.source.last?.endMs,
                  b.source == [raw], abs(end - raw.endMs) <= 450,
                  wordEnd >= anchor, wordEnd <= raw.endMs,
                  let onset = boundaries.confirmedOpening(start: raw.startMs, end: wordEnd, anchor: anchor)
            else { continue }
            replacement.renditions[replacement.renditions.count - 1] = .init(startMs: onset, endMs: raw.endMs)
            reviewed.segments[index].replacement = replacement
        }
        return incorporatingVerifiedParagraphs(from: reviewed.verifyingSplices(with: boundaries))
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
            // Do not accept a replacement if its ranges conflict with an
            // existing decision, even if the resulting gap count increases.
            let previousClaims = result.segments.flatMap { segment in
                ([segment.replacement].compactMap { $0 } + (segment.sentenceReplacements ?? []))
                    .flatMap { $0.original + $0.renditions }
            }
            let overlapsClaim = (replacement.original + replacement.renditions).contains { span in
                previousClaims.contains { $0.startMs < span.endMs && span.startMs < $0.endMs }
            }
            if !overlapsClaim, candidate.retained != result.retained,
               candidate.retained.contains(where: { $0.startMs >= rendition.startMs && $0.endMs <= rendition.endMs }) {
                if let id = candidate.segments[index].readings?.lastIndex(where: { $0.wholeParagraph && $0.interruptedCue != nil }) {
                    candidate.segments[index].readings?[id].decision = .sourceConfirmed
                }
                result = candidate
            }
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
        return result.retained != retained ? result : self
    }

    public struct ParagraphPass: Sendable {
        fileprivate let input: Segment
        fileprivate let output: Segment
        fileprivate let quiet: [PromptProgress.CaptureSpan]
        fileprivate let window: Range<Int>
    }

    /// Cache only settled, local splices. Detours and word-interior joins
    /// require the complete recording and are always verified again.
    public func paragraphPass(_ index: Int, verified: SegmentTimeline,
                              boundaries: AcousticBoundaries) -> ParagraphPass? {
        guard timingVerified, segments.indices.contains(index), verified.segments.indices.contains(index),
              let durationMs, let span = segments[index].boundary else { return nil }
        let input = segments[index]
        guard input.completed, input.phraseJoins == nil, input.replacement == nil,
              input.sentenceReplacements == nil, span.endMs + 1200 <= durationMs,
              input.cuts.allSatisfy({ $0.startMs >= 0 && $0.endMs <= span.endMs }) else { return nil }
        let earliest = min(span.startMs, input.cuts.map(\.startMs).min() ?? span.startMs)
        let window = max(0, earliest - 1200)..<(span.endMs + 1200)
        return ParagraphPass(input: input, output: verified.segments[index],
                             quiet: boundaries.windows(in: window), window: window)
    }

    public func verifyingSplices(with boundaries: AcousticBoundaries?,
                                 reusing passes: [Int: ParagraphPass] = [:]) -> SegmentTimeline {
        var result = self
        func verified(_ replacement: Replacement) -> Replacement? {
            guard timingVerified, let boundaries else { return nil }
            let original = replacement.original.compactMap(boundaries.retainedSpeech)
            let renditions = replacement.renditions.compactMap(boundaries.retainedSpeech)
            guard original.count == replacement.original.count,
                  renditions.count == replacement.renditions.count else { return nil }
            return Replacement(original: original, renditions: renditions)
        }
        for index in result.segments.indices {
            let segment = result.segments[index]
            if timingVerified, let pass = passes[index], segment == pass.input,
               let boundaries, boundaries.windows(in: pass.window) == pass.quiet {
                result.segments[index] = pass.output
                continue
            }
            result.segments[index].cuts = segment.cuts.compactMap { cut in
                guard let boundaries else { return nil }
                let join = segment.phraseJoins?.first { $0.proposed == cut }
                if let verified = boundaries.removedSpeech(cut),
                   verified.endMs <= (join?.restart.startMs ?? Int.max) { return verified }
                guard let join, let firstEnd = join.firstWordEnd,
                      firstEnd > cut.startMs, firstEnd < join.restart.startMs else { return nil }
                return boundaries.joinRepeatedWords(firstEnd: firstEnd, restart: join.restart)
            }
            result.segments[index].phraseJoins = nil
            result.segments[index].replacement = segment.replacement.flatMap(verified)
            result.segments[index].sentenceReplacements = segment.sentenceReplacements?.compactMap(verified)
            for (id, reading) in (segment.readings ?? []).enumerated() where reading.decision == .selected {
                let survives: Bool
                if reading.wholeParagraph {
                    survives = result.segments[index].replacement != nil
                } else {
                    survives = segment.replacement == nil && (segment.sentenceReplacements ?? []).contains {
                        $0.renditions.last == reading.source.first && verified($0) != nil
                    }
                }
                if !survives {
                    result.segments[index].readings?[id].decision = timingVerified ? .unsafeSplice : .missingTiming
                }
            }
        }
        result.retained = result.retainedSpans()
        for index in result.segments.indices {
            let segment = result.segments[index]
            for (id, reading) in (segment.readings ?? []).enumerated() where reading.decision == .selected {
                guard let source = reading.source.first else { continue }
                let selected = segment.replacement.map { [$0] } ?? segment.sentenceReplacements ?? []
                let displaced = selected.contains { replacement in
                    guard let next = replacement.renditions.last,
                          next.startMs < source.endMs, source.startMs < next.endMs else { return false }
                    return !replacement.original.contains { original in
                        result.retained.contains { $0.startMs < original.endMs && original.startMs < $0.endMs }
                    }
                }
                if !displaced { result.segments[index].readings?[id].decision = .conflict }
            }
        }
        return result
    }

    /// Shortens quiet parts of the assembled playback, then maps the cuts
    /// back to the original file clock for export and handoff.
    public func shorteningPauses(
        with boundaries: AcousticBoundaries, speech: [PromptProgress.CaptureSpan]
    ) -> SegmentTimeline {
        guard pauseCuts == nil else { return self }
        let openings = segments.dropFirst().compactMap { segment in
            segment.replacement?.renditions.last?.startMs ?? segment.boundary?.startMs
        }
        let trimmed = PauseTrimming.trim(
            retained, quiet: boundaries.quietWindows, speech: speech,
            paragraphStarts: timingVerified ? openings : []
        )
        var result = self
        // Keep measured silence across recovery and publication, including
        // pauses straddling a retake even when no further trim is needed.
        result.captionSilences = boundaries.quietWindows.filter { $0.endMs - $0.startMs >= 100 }
        guard !trimmed.removed.isEmpty else { return result }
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

extension SegmentTimeline {
    /// Use the next opening rather than a segment's last match. A detour
    /// can push that match past the end of several unrelated paragraphs.
    public func paragraphRange(_ index: Int) -> PromptProgress.CaptureSpan? {
        guard timingVerified, segments.indices.contains(index), let durationMs,
              let duration = playbackIntervals.last?.playback.endMs else { return nil }
        let map = ReviewMap(playbackIntervals)
        func opening(_ i: Int) -> Int? {
            let segment = segments[i]
            guard let start = segment.replacement?.renditions.last?.startMs ?? segment.boundary?.startMs,
                  start >= 0, start < durationMs else { return nil }
            return map.convert(start, toEdited: true)
        }
        guard let start = opening(index),
              let end = index + 1 == segments.count ? duration : opening(index + 1),
              end > start else { return nil }
        return .init(startMs: start, endMs: end)
    }

    /// Keep source clocks intact, even for cuts spanning several reordered clips.
    public func removing(_ cut: PromptProgress.CaptureSpan, inParagraph index: Int) -> SegmentTimeline? {
        guard let range = paragraphRange(index), cut.startMs >= range.startMs, cut.endMs <= range.endMs,
              cut.endMs > cut.startMs, cut.endMs - cut.startMs < range.endMs - range.startMs else { return nil }
        var copy = self
        copy.retained = playbackIntervals.flatMap { clip -> [PromptProgress.CaptureSpan] in
            let a = max(clip.playback.startMs, cut.startMs)
            let b = min(clip.playback.endMs, cut.endMs)
            guard a < b else { return [clip.source] }
            let delta = clip.source.startMs - clip.playback.startMs
            return [PromptProgress.CaptureSpan(startMs: clip.source.startMs, endMs: a + delta),
                    .init(startMs: b + delta, endMs: clip.source.endMs)].filter { $0.endMs > $0.startMs }
        }
        return copy
    }
}
