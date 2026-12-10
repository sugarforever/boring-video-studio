@preconcurrency import AVFoundation
import Foundation
import Speech
import RecorderCore

/// Copies each microphone sample before passing it off the capture queue.
final class PromptAudioTap: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, Sendable {
    let stream: AsyncStream<AnalyzerInput>
    private let continuation: AsyncStream<AnalyzerInput>.Continuation
    private let sourceTime: @Sendable (CMTime) -> CMTime?

    init(sourceTime: @escaping @Sendable (CMTime) -> CMTime?) {
        (stream, continuation) = AsyncStream.makeStream(bufferingPolicy: .bufferingNewest(256))
        self.sourceTime = sourceTime
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let time = sourceTime(sample.presentationTimeStamp), let description = sample.formatDescription,
              let count = Int32(exactly: sample.numSamples), count > 0,
              let buffer = AVAudioPCMBuffer(
                pcmFormat: AVAudioFormat(cmAudioFormatDescription: description), frameCapacity: AVAudioFrameCount(count)
              )
        else { return }
        buffer.frameLength = AVAudioFrameCount(count)
        guard CMSampleBufferCopyPCMDataIntoAudioBufferList(
            sample, at: 0, frameCount: count, into: buffer.mutableAudioBufferList
        ) == noErr else { return }
        continuation.yield(AnalyzerInput(buffer: buffer, bufferStartTime: time.isNumeric ? time : nil))
    }

    func finish() { continuation.finish() }
}

enum PromptSpeech {
    enum Update: Sendable {
        case ready
        case transcript(String, isFinal: Bool, timing: [PromptProgress.TimedText])
    }

    enum Unavailable: Error {
        case language, audioFormat, conversion
    }

    static func run(
        locale: Locale,
        audio: AsyncStream<AnalyzerInput>,
        update: @escaping @MainActor @Sendable (Update) -> Void
    ) async throws {
        if let supported = await DictationTranscriber.supportedLocale(equivalentTo: locale) {
            // Frequent finalization preserves restarts and gives the planner stable paragraph updates.
            let transcriber = DictationTranscriber(
                locale: supported, contentHints: [], transcriptionOptions: [.punctuation],
                reportingOptions: [.volatileResults, .frequentFinalization], attributeOptions: [.audioTimeRange]
            )
            try await analyze(transcriber, audio: audio, update: update)
        } else if SpeechTranscriber.isAvailable,
                  let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale) {
            let transcriber = SpeechTranscriber(locale: supported, preset: .timeIndexedProgressiveTranscription)
            try await analyze(transcriber, audio: audio, update: update)
        } else {
            throw Unavailable.language
        }
    }

    private static func analyze<Module: SpeechModule>(
        _ transcriber: Module,
        audio: AsyncStream<AnalyzerInput>,
        update: @escaping @MainActor @Sendable (Update) -> Void
    ) async throws where Module.Results.Element: RecognizedText {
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
        let input = audio.compactMap { try conversion.convert($0) }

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
                        let timing: [PromptProgress.TimedText] = result.isFinal ? result.text.runs.map { run in
                            let span = run.audioTimeRange.flatMap { time -> PromptProgress.CaptureSpan? in
                                guard let start = Int(exactly: (time.start.seconds * 1000).rounded()),
                                      let end = Int(exactly: (time.end.seconds * 1000).rounded()), start >= 0, end > start
                                else { return nil }
                                return .init(startMs: start, endMs: end)
                            }
                            return PromptProgress.TimedText(text: String(result.text[run.range].characters), span: span)
                        } : []
                        await update(.transcript(String(result.text.characters), isFinal: result.isFinal, timing: timing))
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

private protocol RecognizedText: SpeechModuleResult, Sendable {
    var text: AttributedString { get }
}

extension DictationTranscriber.Result: RecognizedText {}
extension SpeechTranscriber.Result: RecognizedText {}

/// Mutated only by the analyzer's single audio-sequence consumer.
private final class PromptAudioConversion: @unchecked Sendable {
    let format: AVAudioFormat
    private var converter: AVAudioConverter?
    private var nextSample: CMTime = .zero

    init(format: AVAudioFormat) { self.format = format }

    func convert(_ sample: AnalyzerInput) throws -> AnalyzerInput? {
        guard let buffer = try convertBuffer(sample) else { return nil }
        guard let sourceStart = sample.bufferStartTime else { return AnalyzerInput(buffer: buffer) }
        // Resampling can round a buffer up by a frame. Keep the analyzer's sample ranges disjoint.
        let rate = Int32(buffer.format.sampleRate)
        let requested = sourceStart.convertScale(rate, method: .roundHalfAwayFromZero)
        let start = max(requested, nextSample)
        nextSample = start + CMTime(value: Int64(buffer.frameLength), timescale: rate)
        return AnalyzerInput(buffer: buffer, bufferStartTime: start)
    }

    private func convertBuffer(_ sample: AnalyzerInput) throws -> AVAudioPCMBuffer? {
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
