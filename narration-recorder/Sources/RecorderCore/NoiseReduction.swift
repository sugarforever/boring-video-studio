import AVFoundation
import Accelerate
import Foundation

/// All ranges are half-open sample indices in the selected playback version.
public enum NoiseReduction {
    static let reportName = "noise-report.json"

    static func reportURL(in folder: URL) -> URL {
        let current = folder.appendingPathComponent(reportName)
        if FileManager.default.fileExists(atPath: current.path) { return current }
        return folder.appendingPathComponent("fan-report.json")
    }

    public static let rate = 48_000
    static let frame = 480
    static let window = 2400

    public struct Levels: Codable, Sendable {
        public let quiet: Double
        public let speech: Double?
    }
    public struct Block: Codable, Sendable {
        public let start: Int
        public let end: Int
        public let levels: Levels
    }
    public struct Region: Codable, Sendable {
        public let start: Int
        public let end: Int
        public let wetGain: Double
        public let dryGain: Double
        public let usedTrackGain: Bool
        public let fadeSamples: Int
        public let before: Levels
        public let after: Levels
    }
    public struct Report: Codable, Sendable {
        public let original: String
        public let baseline: String
        public let retained: [Range<Int>]
        public let sampleRate: Int
        public let engine: String
        public let baselineDelaySamples: Int
        public let joinFadeSamples: Int
        public let delaySamples: Int
        public let dryMix: Double
        public let originalScan: [Block]
        public let baselineScan: [Block]
        public let regions: [Region]
        public let status: String
    }

    static func read(_ url: URL) throws -> [Float] {
        let file = try AVAudioFile(forReading: url)
        let format = file.processingFormat
        guard format.channelCount == 1, format.sampleRate == Double(rate),
              file.length > 0, let count = AVAudioFrameCount(exactly: file.length),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192) else {
            throw RecorderError.invalidTake("Noise reduction requires a 48 kHz mono WAV.")
        }
        var result = [Float]()
        result.reserveCapacity(Int(count))
        while result.count < count {
            try Task.checkCancellation()
            try file.read(into: buffer, frameCount: min(8192, count - AVAudioFrameCount(result.count)))
            guard buffer.frameLength > 0, let channel = buffer.floatChannelData?[0] else {
                throw RecorderError.invalidTake("Incomplete audio.")
            }
            result.append(contentsOf: UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
        }
        return result
    }

    static func write(_ data: ArraySlice<Float>, to url: URL) throws {
        let format = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: 1)!
        let file = try AVAudioFile(forWriting: url, settings: format.settings)
        defer { file.close() }
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192) else {
            throw RecorderError.invalidTake("Can't allocate the output buffer.")
        }
        for start in stride(from: data.startIndex, to: data.endIndex, by: 8192) {
            let count = min(8192, data.endIndex - start)
            buffer.frameLength = AVAudioFrameCount(count)
            data.withUnsafeBufferPointer { p in
                buffer.floatChannelData![0].update(from: p.baseAddress! + start - data.startIndex, count: count)
            }
            try file.write(from: buffer)
        }
    }

    static func powers(_ samples: ArraySlice<Float>, size: Int) -> [Double] {
        stride(from: samples.startIndex, to: samples.endIndex, by: size).map { i in
            Double(vDSP.meanSquare(samples[i..<min(i + size, samples.endIndex)]))
        }
    }

    static func median(_ values: [Double]) -> Double {
        let sorted = values.sorted()
        return (sorted[sorted.count / 2] + sorted[(sorted.count - 1) / 2]) / 2
    }

    static func levels(_ samples: ArraySlice<Float>, reference: [Double]? = nil) -> Levels {
        let energy = powers(samples, size: window)
        let mask = reference ?? energy
        let threshold = mask.sorted()[(mask.count - 1) / 10]
        let db = energy.map { 10 * log10(max($0, 1e-14)) }
        let quiet = mask.indices.filter { mask[$0] <= threshold }.map { db[$0] }
        let loud = mask.indices.filter { mask[$0] > pow(10.0, -2.8) }.map { db[$0] }
        return Levels(quiet: median(quiet), speech: loud.isEmpty ? nil : median(loud))
    }

    static func scan(_ samples: [Float]) -> [Block] {
        stride(from: 0, to: samples.count, by: 10 * rate).map { i in
            let end = min(i + 10 * rate, samples.count)
            return Block(start: i, end: end, levels: levels(samples[i..<end]))
        }
    }

    public static func scan(_ file: URL) throws -> [Block] { scan(try read(file)) }

    /// The app splices PCM without filters or join fades. Verify that property
    /// directly, including out-of-order retakes and the fractional final ms.
    static func mapping(_ plan: SegmentTimeline?, raw: [Float], old: [Float]) throws -> [Range<Int>] {
        let invalid = RecorderError.invalidTake("The edit timeline doesn't match this recording.")
        var spans = [0..<raw.count]
        if let plan {
            guard let duration = plan.durationMs, abs(duration - raw.count / 48) <= 1 else { throw invalid }
            spans = try plan.retained.map { span in
                guard span.startMs >= 0, span.startMs < span.endMs, span.endMs <= duration else { throw invalid }
                let end = span.endMs == duration ? raw.count : span.endMs * 48
                guard span.startMs * 48 < end, end <= raw.count else { throw invalid }
                return span.startMs * 48..<end
            }
        }
        var cursor = 0
        for span in spans {
            guard span.count <= old.count - cursor,
                  raw[span].elementsEqual(old[cursor..<(cursor + span.count)]) else { throw invalid }
            cursor += span.count
        }
        guard cursor == old.count else { throw invalid }
        return spans
    }

    static func denoise(_ raw: [Float], library: URL) throws -> [Float] {
        let missing = RecorderError.invalidTake("RNNoise is unavailable. Use the packaged Apple silicon app.")
        guard let lib = dlopen(library.path, RTLD_LOCAL | RTLD_NOW) else { throw missing }
        defer { dlclose(lib) }
        guard let create = dlsym(lib, "rnnoise_create"), let process = dlsym(lib, "rnnoise_process_frame"),
              let destroy = dlsym(lib, "rnnoise_destroy"), let size = dlsym(lib, "rnnoise_get_frame_size"),
              unsafeBitCast(size, to: (@convention(c) () -> Int32).self)() == frame,
              let state = unsafeBitCast(create, to: (@convention(c) (OpaquePointer?) -> OpaquePointer?).self)(nil)
        else { throw missing }
        defer { unsafeBitCast(destroy, to: (@convention(c) (OpaquePointer) -> Void).self)(state) }
        typealias Process = @convention(c) (OpaquePointer, UnsafeMutablePointer<Float>, UnsafePointer<Float>) -> Float
        let apply = unsafeBitCast(process, to: Process.self)
        var wet = vDSP.multiply(Float(32768), raw)
        wet.append(contentsOf: repeatElement(0, count: 4 * frame + (frame - raw.count % frame) % frame))
        try wet.withUnsafeMutableBufferPointer { samples in
            for i in stride(from: 0, to: samples.count, by: frame) {
                try Task.checkCancellation()
                let p = samples.baseAddress! + i
                _ = apply(state, p, p)
            }
        }
        return vDSP.multiply(Float(1 / 32768.0), wet)
    }

    static func delay(_ raw: [Float], _ wet: [Float]) throws -> Int {
        let size = window * 4
        let count = raw.count / size
        let invalid = RecorderError.invalidTake("Could not verify RNNoise timing. Use a longer recording with clear speech.")
        guard count > 0 else { throw invalid }
        let energy = powers(raw[0..<(count * size)], size: size)
        let groups = min(count, 12)
        var scores = Array(repeating: [Double](), count: 5)
        func centered(_ slice: ArraySlice<Float>) -> [Float] {
            let samples = Array(slice)
            return vDSP.add(-vDSP.mean(samples), samples)
        }
        for g in 0..<groups {
            let group = (g * count / groups)..<((g + 1) * count / groups)
            let i = group.max { energy[$0] < energy[$1] }! * size
            let x = centered(raw[i..<(i + size)])
            let norm = vDSP.sumOfSquares(x)
            guard norm > 0 else { continue }
            for d in scores.indices {
                let j = i + frame * d
                let y = centered(wet[j..<(j + size)])
                scores[d].append(Double(vDSP.dot(x, y) / max(1e-12, sqrt(norm * vDSP.sumOfSquares(y)))))
            }
        }
        guard !scores[0].isEmpty else { throw invalid }
        let values = scores.map(median)
        let ranked = values.indices.sorted { values[$0] > values[$1] }
        let best = ranked[0]
        guard best > 0, values[best] >= 0.35, values[best] - values[ranked[1]] >= 0.05 else { throw invalid }
        return best * frame
    }

    static func gain(_ old: ArraySlice<Float>, _ wet: ArraySlice<Float>) throws -> Double? {
        let a = powers(old, size: frame)
        let b = powers(wet, size: frame)
        let loud = a.indices.filter { a[$0] > pow(10.0, -2.8) }
        guard !loud.isEmpty else { return nil }
        let scale = sqrt(loud.reduce(0) { $0 + a[$1] } / loud.reduce(0) { $0 + b[$1] })
        guard scale.isFinite else { throw RecorderError.invalidTake("Unable to match speech levels.") }
        return scale
    }

    @discardableResult
    public static func repair(original: URL, baseline: URL, plan: SegmentTimeline?,
                              regions: [Range<Int>], dryMix: Double = 0.06, output: URL,
                              library: URL? = nil) throws -> Report {
        let raw = try read(original)
        let old = original == baseline ? raw : try read(baseline)
        let spans = try mapping(plan, raw: raw, old: old)
        guard !regions.isEmpty, (0..<1).contains(dryMix),
              regions.allSatisfy({ $0.lowerBound >= 0 && $0.upperBound <= old.count && $0.count >= window }),
              zip(regions, regions.dropFirst()).allSatisfy({ $0.upperBound <= $1.lowerBound }) else {
            throw RecorderError.invalidTake("Choose separate regions of at least 50 ms.")
        }
        let engine = library ?? Bundle.main.bundleURL.appendingPathComponent("Contents/Frameworks/librnnoise.dylib")
        let originalScan = scan(raw)
        let baselineScan = original == baseline ? originalScan : scan(old)
        let wet = try denoise(raw, library: engine)
        let offset = try delay(raw, wet)
        var mapped = [Float]()
        mapped.reserveCapacity(old.count)
        for span in spans {
            mapped.append(contentsOf: wet[(span.lowerBound + offset)..<(span.upperBound + offset)])
        }
        var result = old
        var fallback: Double?
        var details = [Region]()
        for range in regions {
            try Task.checkCancellation()
            let local = try gain(old[range], mapped[range])
            if local == nil && fallback == nil { fallback = try gain(old[...], mapped[...]) }
            guard let scale = local ?? fallback else {
                throw RecorderError.invalidTake("No loud speech to match levels. Keep the current version.")
            }
            let fade = min(11520, range.count / 2)
            for i in range {
                let edge = min(i - range.lowerBound, range.upperBound - 1 - i)
                let weight = Float(min(1, Double(edge) / Double(fade - 1)) * (1 - dryMix))
                let value = old[i] * (1 - weight) + mapped[i] * Float(scale) * weight
                guard value.isFinite && abs(value) < 32767.0 / 32768 else {
                    throw RecorderError.invalidTake("Clipping risk. Try a different region or more original sound.")
                }
                result[i] = value
            }
            details.append(Region(start: range.lowerBound, end: range.upperBound, wetGain: scale, dryGain: 1,
                                  usedTrackGain: local == nil, fadeSamples: fade, before: levels(old[range]),
                                  after: levels(result[range], reference: powers(old[range], size: window))))
        }
        let report = Report(original: original.path, baseline: baseline.path, retained: spans, sampleRate: rate,
                            engine: "RNNoise (pyrnnoise 0.4.6)", baselineDelaySamples: 0, joinFadeSamples: 0,
                            delaySamples: offset, dryMix: dryMix, originalScan: originalScan, baselineScan: baselineScan,
                            regions: details, status: "awaiting_audio_approval")
        try FileManager.default.createDirectory(at: output, withIntermediateDirectories: false)
        do {
            try write(result[...], to: output.appendingPathComponent("narration.edited.wav"))
            let ab = output.appendingPathComponent("ab")
            try FileManager.default.createDirectory(at: ab, withIntermediateDirectories: false)
            for (i, range) in regions.enumerated() {
                try write(old[range], to: ab.appendingPathComponent("\(i + 1)-before.wav"))
                try write(result[range], to: ab.appendingPathComponent("\(i + 1)-after.wav"))
            }
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try encoder.encode(report).write(to: output.appendingPathComponent(reportName), options: .atomic)
            return report
        } catch {
            try? FileManager.default.removeItem(at: output)
            throw error
        }
    }
}
