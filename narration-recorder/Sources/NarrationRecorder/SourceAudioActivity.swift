@preconcurrency import AVFoundation
import Foundation
import RecorderCore
import Speech

enum SourceAudioActivity {
    static func boundaries(at url: URL, durationMs: Int) async throws -> AcousticBoundaries {
        let stream = try await PromptSpeech.sourceAudio(at: url, floatPCM: true)
        var energy = AudioEnergy()
        for try await input in stream {
            guard append(input, to: &energy) else { throw PromptSpeech.Unavailable.sourceAudio }
        }
        guard let result = energy.boundaries(durationMs: durationMs, requireContinuous: false) else {
            throw PromptSpeech.Unavailable.sourceAudio
        }
        return result
    }

    static func append(_ input: AnalyzerInput, to energy: inout AudioEnergy) -> Bool {
        guard let start = input.bufferStartTime?.seconds, start.isFinite, start >= 0 else { return false }
        let buffer = input.buffer
        let channels = Int(buffer.format.channelCount)
        let stride = buffer.stride
        func accumulate<Value>(_ data: UnsafePointer<UnsafeMutablePointer<Value>>, normalize: (Value) -> Double) {
            energy.append(start: start, rate: buffer.format.sampleRate, frames: Int(buffer.frameLength),
                          channels: channels) { frames in
                var total = 0.0
                for channel in 0..<channels {
                    let samples = data[channel]
                    for frame in frames {
                        let value = normalize(samples[frame * stride])
                        total += value * value
                    }
                }
                return total
            }
        }
        if let data = buffer.floatChannelData { accumulate(data, normalize: Double.init) }
        else if let data = buffer.int16ChannelData { accumulate(data) { Double($0) / 32768 } }
        else if let data = buffer.int32ChannelData { accumulate(data) { Double($0) / 2147483648 } }
        else { return false }
        return true
    }
}
