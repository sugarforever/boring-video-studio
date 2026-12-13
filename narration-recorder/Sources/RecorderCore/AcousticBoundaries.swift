import Foundation

/// Quiet intervals measured in the original file's sample clock. A transcript
/// timestamp is a search hint, never a safe splice point by itself.
public struct AcousticBoundaries: Sendable {
    private let quiet: [PromptProgress.CaptureSpan]
    let quietWindows: [PromptProgress.CaptureSpan]
    private let durationMs: Int
    private let wordGaps: [PromptProgress.CaptureSpan]

    public init(quiet: [PromptProgress.CaptureSpan], durationMs: Int, wordGaps: [PromptProgress.CaptureSpan]? = nil) {
        quietWindows = quiet.filter { $0.startMs >= 0 && $0.endMs <= durationMs && $0.endMs > $0.startMs }
            .sorted { $0.startMs < $1.startMs }
        self.quiet = quietWindows.filter { $0.endMs - $0.startMs >= 100 }
        self.durationMs = durationMs
        self.wordGaps = wordGaps ?? quietWindows
    }

    private func leadIn(at hint: Int) -> Int? {
        let intervals = nearby(hint, before: 650, after: 60).filter {
            ($0.startMs <= hint && $0.endMs >= hint && $0.endMs <= hint + 1100) ||
                ($0.endMs >= hint - 650 && $0.endMs <= hint + 300)
        }
        if let nearest = intervals.min(by: { abs($0.endMs - hint) < abs($1.endMs - hint) }) {
            return nearest.startMs == 0 ? 0 : nearest.endMs - 45
        }
        return hint <= 500 ? 0 : nil
    }

    private func end(at hint: Int) -> Int? {
        let intervals = nearby(hint, before: 300, after: 500).filter {
            ($0.startMs <= hint && $0.endMs >= hint && $0.startMs >= hint - 1100) ||
                ($0.startMs >= hint - 300 && $0.endMs >= hint - 100)
        }
        if let nearest = intervals.min(by: { abs($0.startMs - hint) < abs($1.startMs - hint) }) {
            return nearest.startMs + 45
        }
        return hint >= durationMs - 350 ? durationMs : nil
    }

    private func nearby(_ hint: Int, before: Int, after: Int) -> ArraySlice<PromptProgress.CaptureSpan> {
        var low = 0
        var high = quiet.count
        while low < high {
            let mid = low + (high - low) / 2
            if quiet[mid].endMs < hint - before { low = mid + 1 } else { high = mid }
        }
        let tail = quiet[low...]
        return tail.prefix { $0.startMs <= hint + after }
    }

    func windows(in range: Range<Int>) -> [PromptProgress.CaptureSpan] {
        Array(nearby(range.lowerBound, before: 0, after: range.count))
    }

    func confirmedOpening(start: Int, end: Int, anchor: Int) -> Int? {
        let pauses = nearby(anchor, before: 450, after: 0).filter {
            $0.startMs >= start && $0.endMs <= end && $0.endMs - $0.startMs >= 500 &&
                abs($0.endMs - anchor) <= 450 && end - $0.endMs <= 650
        }
        return pauses.count == 1 ? pauses[0].endMs : nil
    }

    func retainedSpeech(_ hint: PromptProgress.CaptureSpan) -> PromptProgress.CaptureSpan? {
        guard let start = leadIn(at: hint.startMs), let end = end(at: hint.endMs), end > start else { return nil }
        return .init(startMs: start, endMs: end)
    }

    func verifiedAdjacentRetake(_ retake: PromptProgress.MandarinRetake) -> PromptProgress.CaptureSpan? {
        guard let first = anchoredSpeech(retake.previous), let second = anchoredSpeech(retake.repeatRead),
              first.endMs <= second.startMs else { return nil }
        let gap = second.startMs - first.endMs
        let quietMs = nearby(first.endMs, before: 0, after: gap).reduce(0) { total, span in
            total + max(0, min(span.endMs, second.startMs) - max(span.startMs, first.endMs))
        }
        let end = gap - quietMs <= 120 ? second.startMs : first.endMs
        return .init(startMs: first.startMs, endMs: end)
    }

    private func anchoredSpeech(_ speech: PromptProgress.MandarinRetake.Rendition) -> PromptProgress.CaptureSpan? {
        let opening = speech.opening
        let openingDuration = opening.endMs - opening.startMs
        // Mandarin time ranges may put a whole pause inside the first character.
        // Over that wider search window, ignore short gaps inside a syllable.
        let minimumQuiet = openingDuration > 700 ? 240 : 100
        guard openingDuration <= 3_500, let end = end(at: speech.endMs), end >= opening.endMs else { return nil }
        // An abandoned start may be timestamped late. Only reach farther
        // back across a substantial pause that clears the preceding word.
        let candidates = nearby(opening.startMs, before: 650, after: openingDuration).filter {
            let extended = $0.endMs < opening.startMs - 500
            if extended {
                guard let prior = speech.precedingEndMs, $0.endMs - 45 >= prior,
                      $0.endMs - $0.startMs >= 240 else { return false }
            }
            return $0.endMs <= opening.endMs &&
                $0.endMs - $0.startMs >= minimumQuiet
        }
        let early = openingDuration > 700
            ? candidates.first(where: { $0.endMs >= opening.endMs - 850 })
            : nil
        guard let quietLead = early ?? (openingDuration <= 2_500 ? candidates.last : nil) else { return nil }
        let start = quietLead.endMs - 45
        return end > start ? .init(startMs: start, endMs: end) : nil
    }

    // Continuous speech may have no silence before a repeated phrase. Keep
    // its first word once and join at the same low-energy boundary in both reads.
    func joinRepeatedWords(firstEnd: Int, restart: PromptProgress.CaptureSpan) -> PromptProgress.CaptureSpan? {
        guard restart.endMs - restart.startMs >= 60,
              restart.endMs - restart.startMs <= 650,
              nearby(restart.startMs, before: 150, after: 60).contains(where: {
                  $0.startMs >= firstEnd && abs($0.endMs - restart.startMs) <= 150
              }) else { return nil }
        func interior(near hint: Int) -> Int? {
            wordGaps.compactMap { window -> Int? in
                guard window.endMs - window.startMs >= 20 else { return nil }
                let point = min(max(hint, window.startMs + 10), window.endMs - 10)
                return abs(point - hint) <= 50 ? point : nil
            }.min { abs($0 - hint) < abs($1 - hint) }
        }
        guard let left = interior(near: firstEnd), let right = interior(near: restart.endMs),
              left < restart.startMs, right > restart.startMs else { return nil }
        return .init(startMs: left, endMs: right)
    }

    func removedSpeech(_ hint: PromptProgress.CaptureSpan) -> PromptProgress.CaptureSpan? {
        // Both sides of a removal lead into speech that remains in the output.
        guard let start = leadIn(at: hint.startMs), let end = leadIn(at: hint.endMs), end > start else { return nil }
        return .init(startMs: start, endMs: end)
    }
}
