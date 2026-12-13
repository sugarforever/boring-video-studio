import Foundation

/// Detects long pauses in playback order, including quiet that spans a retake splice.
enum PauseTrimming {
    typealias Span = PromptProgress.CaptureSpan

    private struct Piece {
        let source: Span
        let playback: Span

        func playbackSpan(for sourceRange: Span) -> Span {
            let offset = playback.startMs - source.startMs
            return .init(startMs: sourceRange.startMs + offset, endMs: sourceRange.endMs + offset)
        }

        func sourceSpan(for playbackRange: Span) -> Span {
            let offset = source.startMs - playback.startMs
            return .init(startMs: playbackRange.startMs + offset, endMs: playbackRange.endMs + offset)
        }
    }

    static func trim(
        _ retained: [Span], quiet: [Span], speech: [Span], paragraphStarts: [Int] = []
    ) -> (kept: [Span], removed: [Span]) {
        var duration = 0
        let pieces = retained.map { span in
            let start = duration
            duration += span.endMs - span.startMs
            return Piece(source: span, playback: .init(startMs: start, endMs: duration))
        }
        let measured = project(quiet, onto: pieces)
        guard measured != [Span(startMs: 0, endMs: duration)] else { return (retained, []) }
        // A recognizer can stretch a token far into a pause. For long
        // tokens crossing an acoustic boundary, trust the measured onset
        // or release. Do this before a retake splits the token. Preserve
        // short words even when wholly inside a quiet stretch.
        let longQuiet = merged(quiet.filter { $0.endMs - $0.startMs >= 500 }.sorted { $0.startMs < $1.startMs })
        let protected = speech.flatMap { word -> [Span] in
            guard word.endMs - word.startMs >= 900 else { return [word] }
            let overlap = overlapping(longQuiet, word).filter { $0.endMs - $0.startMs >= 500 }
            guard !overlap.isEmpty else { return [word] }
            return subtract(overlap, from: word)
        }
        let speechPlayback = project(protected, onto: pieces)
        let quietPlayback = measured.flatMap { subtract(speechPlayback, from: $0) }
        let openings = project(paragraphStarts.map { Span(startMs: $0, endMs: $0 + 1) }, onto: pieces)
        let leading = edgeQuiet(quietPlayback, firstSpeech: speechPlayback.first?.startMs)
        let trailing = edgeQuiet(quietPlayback.reversed().map {
            .init(startMs: duration - $0.endMs, endMs: duration - $0.startMs)
        }, firstSpeech: speechPlayback.last.map { duration - $0.endMs })
        // A silent or essentially empty recording should stay available in full.
        guard leading + trailing < duration - 200 else { return (retained, []) }

        var cuts: [Span] = []
        if leading >= 600 { cuts.append(.init(startMs: 0, endMs: leading - 180)) }
        let pauses = quietPlayback.filter { $0.startMs >= leading && $0.endMs <= duration - trailing }
        for span in pauses where span.endMs - span.startMs >= 900 {
            let atParagraph = !overlapping(openings, .init(startMs: span.endMs - 250, endMs: span.endMs + 250)).isEmpty
            let target = naturalGap(around: span, pauses: pauses, speech: speechPlayback) + (atParagraph ? 300 : 0)
            // Leave room for emphasis. Only shorten a clear outlier, and
            // keep breathing space on both sides of the splice.
            guard span.endMs - span.startMs >= max(900, target * 5 / 3) else { continue }
            cuts.append(.init(startMs: span.startMs + target / 2, endMs: span.endMs - (target - target / 2)))
        }
        if trailing >= 700 { cuts.append(.init(startMs: duration - trailing + 260, endMs: duration)) }

        let kept = pieces.flatMap { piece in
            subtract(cuts, from: piece.playback).map(piece.sourceSpan)
        }
        let removed = pieces.flatMap { piece in
            overlapping(cuts, piece.playback).map(piece.sourceSpan)
        }
        return kept.isEmpty ? (retained, []) : (kept, removed)
    }

    /// Sample either side in playback time. Exclude long hesitations from
    /// the baseline and use medians so one unusual breath cannot set the pace.
    private static func naturalGap(around gap: Span, pauses: [Span], speech: [Span]) -> Int {
        let window = Span(startMs: gap.startMs - 12_000, endMs: gap.endMs + 12_000)
        func median(_ spans: [Span], within bounds: ClosedRange<Int>) -> Int? {
            let lengths = overlapping(spans, window).filter { $0 != gap }
                .map { $0.endMs - $0.startMs }.filter(bounds.contains).sorted()
            return lengths.count >= 3 ? lengths[lengths.count / 2] : nil
        }
        let breath = median(pauses, within: 120...1000) ?? 320
        let phrase = median(speech, within: 100...1200) ?? 400
        return min(950, max(400, breath + phrase / 2))
    }

    private static func subtract(_ cuts: [Span], from window: Span) -> [Span] {
        var spans: [Span] = []
        var position = window.startMs
        for cut in overlapping(cuts, window) {
            if position < cut.startMs {
                spans.append(.init(startMs: position, endMs: cut.startMs))
            }
            position = cut.endMs
        }
        if position < window.endMs {
            spans.append(.init(startMs: position, endMs: window.endMs))
        }
        return spans
    }

    private static func edgeQuiet(_ quiet: [Span], firstSpeech: Int?) -> Int {
        var end = 0
        for span in quiet {
            let gap = span.startMs - end
            // At the outer edges only, pass a brief isolated sound when the
            // transcript independently places speech farther in.
            if gap > 0, !(gap <= 120 && firstSpeech.map { span.startMs <= $0 } == true) { break }
            end = span.endMs
        }
        return end
    }

    private static func project(_ source: [Span], onto pieces: [Piece]) -> [Span] {
        let intervals = merged(source.sorted { $0.startMs < $1.startMs })
        return merged(pieces.flatMap { piece in
            overlapping(intervals, piece.source).map(piece.playbackSpan)
        })
    }

    private static func merged(_ intervals: [Span]) -> [Span] {
        var result: [Span] = []
        for span in intervals where span.endMs > span.startMs {
            if let last = result.last, last.endMs >= span.startMs {
                result[result.count - 1] = .init(startMs: last.startMs, endMs: max(last.endMs, span.endMs))
            } else {
                result.append(span)
            }
        }
        return result
    }

    private static func overlapping(_ intervals: [Span], _ window: Span) -> [Span] {
        var low = 0
        var high = intervals.count
        while low < high {
            let mid = low + (high - low) / 2
            if intervals[mid].endMs <= window.startMs { low = mid + 1 } else { high = mid }
        }
        return intervals[low...].prefix { $0.startMs < window.endMs }.map {
            .init(startMs: max($0.startMs, window.startMs), endMs: min($0.endMs, window.endMs))
        }
    }
}
