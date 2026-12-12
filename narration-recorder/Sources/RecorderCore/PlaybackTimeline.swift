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

    /// Keep a run once, in the interval containing its midpoint. This avoids
    /// duplicating a word across a splice. Never interpolate unsourced words.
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
                let midpoint = span.startMs + (span.endMs - span.startMs) / 2
                var lower = 0
                var upper = intervals.count
                while lower < upper {
                    let mid = lower + (upper - lower) / 2
                    if intervals[mid].source.endMs <= midpoint { lower = mid + 1 } else { upper = mid }
                }
                guard lower < intervals.count else { continue }
                let interval = intervals[lower]
                guard interval.source.startMs <= midpoint else { continue }
                let offset = interval.playback.startMs - interval.source.startMs
                let start = max(span.startMs, interval.source.startMs) + offset
                let end = min(durationMs, min(span.endMs, interval.source.endMs) + offset)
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
