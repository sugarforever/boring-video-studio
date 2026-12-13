import Foundation

/// Fixed-size summaries in source time. Unobserved bins remain unknown, never silent.
public struct AudioEnergy: Sendable {
    private static let stepMs = 10
    private var energy: [Double] = []
    private var samples: [Int] = []
    private var first: Double?
    private var last: Double?
    private var continuous = true

    public init() {}

    /// A capture channel can report a finite value far below the meter floor at startup.
    public static func meterPower(_ decibels: Float) -> Float {
        guard decibels.isFinite else { return -160 }
        return min(0, max(-160, decibels))
    }

    public mutating func append(
        start: Double, rate: Double, frames: Int, channels: Int, sumSquares: (Range<Int>) -> Double
    ) {
        guard rate.isFinite, rate > 0, frames > 0, channels > 0, start.isFinite, start >= 0 else {
            continuous = false
            return
        }
        if let last, abs(start - last) > 0.002 { continuous = false }
        if first == nil { first = start }
        last = start + Double(frames) / rate
        var frame = 0
        while frame < frames {
            let time = start + Double(frame) / rate
            let binsPerSecond = 1000.0 / Double(Self.stepMs)
            let index = Int((time * binsPerSecond).rounded(.down))
            let until = Int(ceil((Double(index + 1) / binsPerSecond - start) * rate))
            let end = min(frames, max(frame + 1, until))
            while energy.count <= index {
                energy.append(0)
                samples.append(0)
            }
            energy[index] += sumSquares(frame..<end)
            samples[index] += (end - frame) * channels
            frame = end
        }
    }

    public var capturedMs: Int { Int(((last ?? 0) * 1000).rounded()) }

    /// Reject discontinuous microphone clocks or an unflushed tail. The caller
    /// can always rebuild the same summaries from the finalized media file.
    public func boundaries(durationMs: Int, requireContinuous: Bool = true, fromMs: Int = 0) -> AcousticBoundaries? {
        let stepMs = Self.stepMs
        guard durationMs > 0, let first, let last else { return nil }
        if requireContinuous {
            guard continuous, first <= 0.04, abs(last * 1000 - Double(durationMs)) <= 40 else { return nil }
        }
        let count = (durationMs + stepMs - 1) / stepMs
        let lower = max(0, fromMs / stepMs)
        guard lower < count else { return nil }
        let rms: [Double?] = (lower..<count).map { index in
            guard samples.indices.contains(index), samples[index] > 0 else { return nil }
            return sqrt(energy[index] / Double(samples[index]))
        }
        let sorted = rms.compactMap { $0 }.sorted()
        guard !sorted.isEmpty else { return nil }
        let noise = sorted[(sorted.count - 1) / 5]
        let speech = sorted[(sorted.count - 1) * 4 / 5]
        let threshold = min(0.018, max(noise * 2.5, max(0.0015, speech * 0.055)))

        func windows(below limit: Double) -> [PromptProgress.CaptureSpan] {
            var quiet: [PromptProgress.CaptureSpan] = []
            var start: Int?
            for (offset, value) in rms.enumerated() {
                let index = lower + offset
                if let value, value <= limit {
                    if start == nil { start = index * stepMs }
                } else if let beginning = start {
                    quiet.append(.init(startMs: beginning, endMs: index * stepMs))
                    start = nil
                }
            }
            if let start { quiet.append(.init(startMs: start, endMs: durationMs)) }
            return quiet
        }
        // A matched word boundary can be a soft consonant. Only paired
        // phrase joins use this level, never pause trimming or paragraph cuts.
        let wordLevel = min(0.022, threshold * 2)
        return AcousticBoundaries(quiet: windows(below: threshold), durationMs: durationMs,
                                  wordGaps: windows(below: wordLevel))
    }
}
