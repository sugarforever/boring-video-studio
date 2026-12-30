@preconcurrency import AVFoundation
import Foundation

/// Gives saved-file recognition the same continuous PCM input for WAV and
/// MOV takes. Decode gaps stay on the original asset clock.
enum RecordedSpeechPCM {
    static func write(from original: URL, to output: URL) async throws {
        let audio = try await PromptSpeech.sourceAudio(at: original, floatPCM: true)
        var writer: AVAudioFile?
        var silence: AVAudioPCMBuffer?
        var scratch: AVAudioPCMBuffer?
        defer { writer?.close() }

        for try await input in audio {
            try Task.checkCancellation()
            let buffer = input.buffer
            let format = buffer.format
            let rate = format.sampleRate
            guard let time = input.bufferStartTime?.seconds,
                  let start = Int64(exactly: (time * rate).rounded()), start >= 0,
                  format.commonFormat == .pcmFormatFloat32, format.isInterleaved else {
                throw PromptSpeech.Unavailable.sourceAudio
            }

            if writer == nil {
                let settings: [String: Any] = [
                    AVFormatIDKey: kAudioFormatLinearPCM,
                    AVSampleRateKey: rate,
                    AVNumberOfChannelsKey: Int(format.channelCount),
                    AVLinearPCMBitDepthKey: 16,
                    AVLinearPCMIsFloatKey: false
                ]
                writer = try AVAudioFile(forWriting: output, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: true)
                silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192)
            }
            guard let writer, let silence, writer.processingFormat == format else {
                throw PromptSpeech.Unavailable.audioFormat
            }

            while writer.framePosition < start {
                silence.frameLength = AVAudioFrameCount(min(start - writer.framePosition, Int64(silence.frameCapacity)))
                let data = UnsafeMutableAudioBufferListPointer(silence.mutableAudioBufferList)
                for channel in data {
                    channel.mData?.initializeMemory(as: UInt8.self, repeating: 0, count: Int(channel.mDataByteSize))
                }
                try writer.write(from: silence)
            }
            let overlap = writer.framePosition - start
            if overlap == 0 {
                try writer.write(from: buffer)
            } else if overlap < Int64(buffer.frameLength) {
                let length = buffer.frameLength - AVAudioFrameCount(overlap)
                if (scratch?.frameCapacity ?? 0) < length {
                    scratch = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: length)
                }
                guard let scratch, let samples = buffer.floatChannelData, let target = scratch.floatChannelData
                else { throw PromptSpeech.Unavailable.audioFormat }
                scratch.frameLength = length
                let channels = Int(format.channelCount)
                target[0].update(from: samples[0].advanced(by: Int(overlap) * channels), count: Int(length) * channels)
                try writer.write(from: scratch)
            }
        }
        guard let writer, writer.length > 0 else { throw PromptSpeech.Unavailable.sourceAudio }
    }
}
