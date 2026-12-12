import Foundation

/// A half-open interval in each clock. Source order can differ from playback order.
public struct PlaybackInterval: Codable, Equatable, Sendable {
    public let source: PromptProgress.CaptureSpan
    public let playback: PromptProgress.CaptureSpan
}

extension SegmentTimeline {
    public var playbackIntervals: [PlaybackInterval] {
        var cursor = 0
        return retained.map { source in
            let start = cursor
            cursor += source.endMs - source.startMs
            return PlaybackInterval(source: source, playback: .init(startMs: start, endMs: cursor))
        }
    }

    private struct TranscriptPacket: Codable {
        let text: String
        let timing: [PromptProgress.TimedText]
    }

    /// Apple can include the entire preceding pause in a word timestamp.
    /// Locate the spoken part before assigning the word to one side of a join.
    private func spokenRange(_ span: PromptProgress.CaptureSpan, text: String) -> PromptProgress.CaptureSpan? {
        guard let quiet = captionSilences else { return span }
        var lower = 0
        var upper = quiet.count
        while lower < upper {
            let mid = lower + (upper - lower) / 2
            if quiet[mid].endMs <= span.startMs { lower = mid + 1 } else { upper = mid }
        }
        let singleWord = text.split(whereSeparator: { $0.isWhitespace }).count == 1
        var start = span.startMs
        var end = span.endMs
        for gap in quiet[lower...] {
            if gap.startMs >= end { break }
            // Brief sounds in a long pause can split it into several gaps.
            // A single word ending after that pause belongs to the final onset.
            let trailingWord = singleWord && span.endMs - span.startMs > 700 &&
                gap.endMs - gap.startMs >= 200 && end - gap.endMs >= 60
            if gap.startMs <= start + 40 || trailingWord {
                start = gap.endMs
            } else if gap.endMs >= end - 40 {
                end = gap.startMs
            }
        }
        guard start < end else { return nil }
        return .init(startMs: start, endMs: end)
    }

    /// Keep a run once, even when it overlaps multiple retained intervals.
    public func playbackTranscript(from source: Data, durationMs: Int) throws -> Data {
        guard timingVerified, durationMs > 0 else { return Data() }
        let intervals = playbackIntervals.sorted { $0.source.startMs < $1.source.startMs }
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()
        var groups: [Int: [PromptProgress.TimedText]] = [:]
        for line in source.split(separator: 10) {
            let packet = try decoder.decode(TranscriptPacket.self, from: Data(line))
            var previous: Int?
            for run in packet.timing {
                guard let span = run.span, span.startMs >= 0, span.endMs > span.startMs else {
                    if let previous, run.span == nil, !run.text.contains(where: { $0.isLetter || $0.isNumber }) {
                        groups[previous, default: []].append(run)
                    }
                    continue
                }
                previous = nil
                var lower = 0
                var upper = intervals.count
                while lower < upper {
                    let mid = lower + (upper - lower) / 2
                    if intervals[mid].source.endMs <= span.startMs { lower = mid + 1 } else { upper = mid }
                }
                guard lower < intervals.count, intervals[lower].source.startMs < span.endMs else { continue }
                // A quiet consonant inside an intact interval is still part of the word.
                // Only consult energy when a splice actually intersects this token.
                let spoken: PromptProgress.CaptureSpan
                let first = intervals[lower].source
                if first.startMs <= span.startMs && span.endMs <= first.endMs {
                    spoken = span
                } else {
                    guard let range = spokenRange(span, text: run.text) else { continue }
                    spoken = range
                }
                let midpoint = spoken.startMs + (spoken.endMs - spoken.startMs) / 2
                while lower < intervals.count && intervals[lower].source.endMs <= midpoint { lower += 1 }
                guard lower < intervals.count else { continue }
                let interval = intervals[lower]
                guard interval.source.startMs <= midpoint else { continue }
                let offset = interval.playback.startMs - interval.source.startMs
                let start = max(spoken.startMs, interval.source.startMs) + offset
                let end = min(durationMs, min(spoken.endMs, interval.source.endMs) + offset)
                guard start < end else { continue }
                let key = interval.playback.startMs
                groups[key, default: []].append(.init(text: run.text, span: .init(startMs: start, endMs: end)))
                previous = key
            }
        }
        var result = Data()
        var cursor = 0
        for key in groups.keys.sorted() {
            var runs: [PromptProgress.TimedText] = []
            for run in groups[key] ?? [] {
                guard let span = run.span else {
                    if !runs.isEmpty { runs.append(run) }
                    continue
                }
                if runs.isEmpty, run.text.allSatisfy({ $0.isWhitespace || "，。！？；、,.!?;".contains($0) }) {
                    continue
                }
                guard span.endMs > cursor else { continue }
                runs.append(.init(text: run.text, span: .init(startMs: max(cursor, span.startMs), endMs: span.endMs)))
                cursor = span.endMs
            }
            guard !runs.isEmpty else { continue }
            result.append(try encoder.encode(TranscriptPacket(text: runs.map(\.text).joined(), timing: runs)))
            result.append(10)
        }
        return result
    }
}

/// The same source instant can land earlier in an edited retake. Removed
/// material maps to the closest surviving edge, preferring the next word.
public struct ReviewMap: Sendable {
    private let intervals: [PlaybackInterval]
    public let joins: [Int]

    public init(_ intervals: [PlaybackInterval]) {
        self.intervals = intervals
        joins = zip(intervals, intervals.dropFirst()).compactMap { left, right in
            left.source.endMs == right.source.startMs ? nil : right.playback.startMs
        }
    }

    public init(timelineURL: URL?) {
        guard let timelineURL, let data = try? Data(contentsOf: timelineURL),
              let timeline = try? JSONDecoder().decode(SegmentTimeline.self, from: data) else {
            self.init([])
            return
        }
        self.init(timeline.playbackIntervals)
    }

    public func convert(_ milliseconds: Int, toEdited: Bool) -> Int {
        var closest = milliseconds
        var distance = Int.max
        for interval in intervals {
            let from = toEdited ? interval.source : interval.playback
            let to = toEdited ? interval.playback : interval.source
            if from.startMs <= milliseconds, milliseconds < from.endMs {
                return to.startMs + (milliseconds - from.startMs)
            }
            let ahead = milliseconds < from.startMs
            let gap = ahead ? from.startMs - milliseconds : milliseconds - from.endMs
            if gap < distance || (gap == distance && ahead) {
                closest = ahead ? to.startMs : to.endMs
                distance = gap
            }
        }
        return closest
    }
}
