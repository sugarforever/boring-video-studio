@preconcurrency import AVFoundation
import Foundation
import RecorderCore

enum SourceAudioActivity {
    static func boundaries(at url: URL, durationMs: Int) async throws -> AcousticBoundaries {
        let stream = try await PromptSpeech.sourceAudio(at: url, floatPCM: true)
        let stepMs = 10
        var energy = [Double](repeating: 0, count: (durationMs + stepMs - 1) / stepMs)
        var samples = [Int](repeating: 0, count: energy.count)
        for try await input in stream {
            let buffer = input.buffer
            guard let sourceStart = input.bufferStartTime?.seconds, sourceStart.isFinite,
                  let data = buffer.floatChannelData, buffer.format.sampleRate > 0 else {
                throw PromptSpeech.Unavailable.sourceAudio
            }
            let rate = buffer.format.sampleRate
            var frame = 0
            let count = Int(buffer.frameLength)
            let channels = Int(buffer.format.channelCount)
            while frame < count {
                let ms = (sourceStart + Double(frame) / rate) * 1000
                let index = Int((ms / Double(stepMs)).rounded(.down))
                let until = Int(ceil((Double((index + 1) * stepMs) / 1000 - sourceStart) * rate))
                let end = min(count, max(frame + 1, until))
                if energy.indices.contains(index) {
                    var total = 0.0
                    for channel in 0..<channels {
                        let channelData = data[channel]
                        for index in frame..<end {
                            let value = Double(channelData[index * buffer.stride])
                            total += value * value
                        }
                    }
                    energy[index] += total
                    samples[index] += (end - frame) * channels
                }
                frame = end
            }
        }

        let rms = energy.indices.map { index in
            samples[index] == 0 ? nil : sqrt(energy[index] / Double(samples[index]))
        }
        let sorted = rms.compactMap { $0 }.sorted()
        guard !sorted.isEmpty else { throw PromptSpeech.Unavailable.sourceAudio }
        let noise = sorted[(sorted.count - 1) / 5]
        let speech = sorted[(sorted.count - 1) * 4 / 5]
        let threshold = min(0.018, max(noise * 2.5, max(0.0015, speech * 0.055)))

        var quiet: [PromptProgress.CaptureSpan] = []
        var start: Int?
        for (index, value) in rms.enumerated() {
            if let value, value <= threshold {
                if start == nil { start = index * stepMs }
            } else if let beginning = start {
                quiet.append(.init(startMs: beginning, endMs: index * stepMs))
                start = nil
            }
        }
        if let start { quiet.append(.init(startMs: start, endMs: durationMs)) }
        return AcousticBoundaries(quiet: quiet, durationMs: durationMs)
    }
}
