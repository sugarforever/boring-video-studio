import Foundation

/// Quiet intervals measured in the original file's sample clock. A transcript
/// timestamp is a search hint, never a safe splice point by itself.
public struct AcousticBoundaries: Sendable {
    private let quiet: [PromptProgress.CaptureSpan]
    private let durationMs: Int

    public init(quiet: [PromptProgress.CaptureSpan], durationMs: Int) {
        self.quiet = quiet.filter { $0.endMs - $0.startMs >= 100 }.sorted { $0.startMs < $1.startMs }
        self.durationMs = durationMs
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

    func retainedSpeech(_ hint: PromptProgress.CaptureSpan) -> PromptProgress.CaptureSpan? {
        guard let start = leadIn(at: hint.startMs), let end = end(at: hint.endMs), end > start else { return nil }
        return .init(startMs: start, endMs: end)
    }

    func removedSpeech(_ hint: PromptProgress.CaptureSpan) -> PromptProgress.CaptureSpan? {
        // Both sides of a removal lead into speech that remains in the output.
        guard let start = leadIn(at: hint.startMs), let end = leadIn(at: hint.endMs), end > start else { return nil }
        return .init(startMs: start, endMs: end)
    }
}
