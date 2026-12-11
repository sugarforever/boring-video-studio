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

    static func trim(_ retained: [Span], quiet: [Span], speech: [Span]) -> (kept: [Span], removed: [Span]) {
        var duration = 0
        let pieces = retained.map { span in
            let start = duration
            duration += span.endMs - span.startMs
            return Piece(source: span, playback: .init(startMs: start, endMs: duration))
        }
        let quietPlayback = project(quiet, onto: pieces)
        let speechPlayback = project(speech, onto: pieces)
        let leading = edgeQuiet(quietPlayback, firstSpeech: speechPlayback.first?.startMs)
        let trailing = edgeQuiet(quietPlayback.reversed().map {
            .init(startMs: duration - $0.endMs, endMs: duration - $0.startMs)
        }, firstSpeech: speechPlayback.last.map { duration - $0.endMs })
        // A silent or essentially empty recording should stay available in full.
        guard leading + trailing < duration - 200 else { return (retained, []) }

        var cuts: [Span] = []
        if leading >= 600 { cuts.append(.init(startMs: 0, endMs: leading - 180)) }
        for span in quietPlayback where span.startMs >= leading && span.endMs <= duration - trailing {
            if span.endMs - span.startMs >= 900 {
                cuts.append(.init(startMs: span.startMs + 260, endMs: span.endMs - 260))
            }
        }
        if trailing >= 700 { cuts.append(.init(startMs: duration - trailing + 260, endMs: duration)) }

        let kept = pieces.flatMap { piece in
            var spans: [Span] = []
            var position = piece.playback.startMs
            for cut in overlapping(cuts, piece.playback) {
                if position < cut.startMs {
                    spans.append(piece.sourceSpan(for: .init(startMs: position, endMs: cut.startMs)))
                }
                position = cut.endMs
            }
            if position < piece.playback.endMs {
                spans.append(piece.sourceSpan(for: .init(startMs: position, endMs: piece.playback.endMs)))
            }
            return spans
        }
        let removed = pieces.flatMap { piece in
            overlapping(cuts, piece.playback).map(piece.sourceSpan)
        }
        return kept.isEmpty ? (retained, []) : (kept, removed)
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
