@preconcurrency import AVFoundation
import Foundation
import Speech

/// Copies each microphone sample before passing it off the capture queue.
final class PromptAudioTap: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, Sendable {
    let stream: AsyncStream<AnalyzerInput>
    private let continuation: AsyncStream<AnalyzerInput>.Continuation
    private let isRecording: @Sendable () -> Bool

    init(isRecording: @escaping @Sendable () -> Bool) {
        (stream, continuation) = AsyncStream.makeStream(bufferingPolicy: .bufferingNewest(256))
        self.isRecording = isRecording
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard isRecording(), let description = sample.formatDescription,
              let count = Int32(exactly: sample.numSamples), count > 0,
              let buffer = AVAudioPCMBuffer(
                pcmFormat: AVAudioFormat(cmAudioFormatDescription: description), frameCapacity: AVAudioFrameCount(count)
              )
        else { return }
        buffer.frameLength = AVAudioFrameCount(count)
        guard CMSampleBufferCopyPCMDataIntoAudioBufferList(
            sample, at: 0, frameCount: count, into: buffer.mutableAudioBufferList
        ) == noErr else { return }
        continuation.yield(AnalyzerInput(buffer: buffer))
    }

    func finish() { continuation.finish() }
}

enum PromptSpeech {
    enum Update: Sendable {
        case ready
        case transcript(String, isFinal: Bool)
    }

    enum Unavailable: Error {
        case language, audioFormat, conversion
    }

    static func run(
        locale: Locale,
        audio: AsyncStream<AnalyzerInput>,
        update: @escaping @MainActor @Sendable (Update) -> Void
    ) async throws {
        guard SpeechTranscriber.isAvailable,
              let supportedLocale = await SpeechTranscriber.supportedLocale(equivalentTo: locale)
        else { throw Unavailable.language }

        let transcriber = SpeechTranscriber(locale: supportedLocale, preset: .timeIndexedProgressiveTranscription)
        if let assets = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
            try await assets.downloadAndInstall()
        }
        try Task.checkCancellation()
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
        else { throw Unavailable.audioFormat }

        let analyzer = SpeechAnalyzer(modules: [transcriber])
        try await analyzer.prepareToAnalyze(in: format)
        try Task.checkCancellation()
        let conversion = PromptAudioConversion(format: format)
        let input = audio.compactMap { sample in
            try conversion.convert(sample).map { AnalyzerInput(buffer: $0) }
        }

        try await withTaskCancellationHandler {
            try await withThrowingTaskGroup(of: Void.self) { group in
                group.addTask {
                    if let end = try await analyzer.analyzeSequence(input) {
                        try await analyzer.finalizeAndFinish(through: end)
                    } else {
                        await analyzer.cancelAndFinishNow()
                    }
                }
                group.addTask {
                    await update(.ready)
                    for try await result in transcriber.results {
                        await update(.transcript(String(result.text.characters), isFinal: result.isFinal))
                    }
                }
                do {
                    while try await group.next() != nil {}
                } catch {
                    group.cancelAll()
                    await analyzer.cancelAndFinishNow()
                    throw error
                }
            }
        } onCancel: {
            Task { await analyzer.cancelAndFinishNow() }
        }
    }
}

/// Mutated only by the analyzer's single audio-sequence consumer.
private final class PromptAudioConversion: @unchecked Sendable {
    let format: AVAudioFormat
    private var converter: AVAudioConverter?

    init(format: AVAudioFormat) { self.format = format }

    func convert(_ sample: AnalyzerInput) throws -> AVAudioPCMBuffer? {
        let buffer = sample.buffer
        if buffer.format == format { return buffer }
        if converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: format)
        }
        let frames = Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate
        guard let converter, let capacity = AVAudioFrameCount(exactly: frames.rounded(.up) + 32),
              let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity)
        else { throw PromptSpeech.Unavailable.conversion }

        var error: NSError?
        let supply = PromptConversionInput(sample)
        let status = converter.convert(to: converted, error: &error) { _, flag in supply.next(flag) }
        guard status != .error else { throw error ?? PromptSpeech.Unavailable.conversion }
        return converted.frameLength > 0 ? converted : nil
    }
}

// AVAudioConverter invokes the input block synchronously within one convert call.
private final class PromptConversionInput: @unchecked Sendable {
    private var sample: AnalyzerInput?

    init(_ sample: AnalyzerInput) { self.sample = sample }

    func next(_ status: UnsafeMutablePointer<AVAudioConverterInputStatus>) -> AVAudioBuffer? {
        let result = sample
        sample = nil
        status.pointee = result == nil ? .noDataNow : .haveData
        return result?.buffer
    }
}
