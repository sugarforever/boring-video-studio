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
        guard let time = sourceTime(sample.presentationTimeStamp),
              let buffer = PromptSpeech.copyPCM(from: sample) else { return }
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
        case language, audioFormat, conversion, sourceAudio
    }

    /// Prepare the same local model before capture. Recording never waits for this hint.
    static func prewarm(locale: Locale) async throws {
        if let supported = await DictationTranscriber.supportedLocale(equivalentTo: locale) {
            try await prepare(dictation(supported))
        } else if SpeechTranscriber.isAvailable,
                  let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale) {
            try await prepare(SpeechTranscriber(locale: supported, preset: .timeIndexedProgressiveTranscription))
        }
    }

    private static func dictation(_ locale: Locale) -> DictationTranscriber {
        DictationTranscriber(
            locale: locale, contentHints: [], transcriptionOptions: [.punctuation],
            reportingOptions: [.volatileResults, .frequentFinalization], attributeOptions: [.audioTimeRange]
        )
    }

    static func run<Audio: AsyncSequence & Sendable>(
        locale: Locale,
        audio: Audio,
        reviewingFile: Bool = false,
        update: @escaping @MainActor @Sendable (Update) async -> Void
    ) async throws where Audio.Element == AnalyzerInput {
        let speechLocale = SpeechTranscriber.isAvailable
            ? await SpeechTranscriber.supportedLocale(equivalentTo: locale) : nil
        if reviewingFile, let supported = speechLocale {
            let transcriber = SpeechTranscriber(locale: supported, preset: .timeIndexedProgressiveTranscription)
            try await analyze(transcriber, audio: audio, update: update)
        } else if let supported = await DictationTranscriber.supportedLocale(equivalentTo: locale) {
            // Frequent finalization preserves restarts and gives the planner stable paragraph updates.
            let transcriber = dictation(supported)
            try await analyze(transcriber, audio: audio, update: update)
        } else if let supported = speechLocale {
            let transcriber = SpeechTranscriber(locale: supported, preset: .timeIndexedProgressiveTranscription)
            try await analyze(transcriber, audio: audio, update: update)
        } else {
            throw Unavailable.language
        }
    }

    @MainActor
    static func reviewEnding(
        locale: Locale, audio: AsyncStream<AnalyzerInput>
    ) async throws -> [PromptProgress.TimedText] {
        guard SpeechTranscriber.isAvailable,
              let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale)
        else { return [] }
        let transcriber = SpeechTranscriber(locale: supported, preset: .timeIndexedProgressiveTranscription)
        var transcript: [PromptProgress.TimedText] = []
        try await analyze(transcriber, audio: audio) { update in
            if case let .transcript(_, true, timing) = update {
                transcript.append(contentsOf: timing)
            }
        }
        return transcript
    }

    static func sourceAudio(
        at url: URL, floatPCM: Bool = false, window: PromptProgress.CaptureSpan? = nil
    ) async throws -> AsyncThrowingStream<AnalyzerInput, Error> {
        let input = try await RecordedSpeechInput(url: url, floatPCM: floatPCM, window: window)
        return AsyncThrowingStream(unfolding: { try await input.next() })
    }

    static func copyPCM(from sample: CMSampleBuffer) -> AVAudioPCMBuffer? {
        guard let description = sample.formatDescription,
              let count = Int32(exactly: sample.numSamples), count > 0,
              let buffer = AVAudioPCMBuffer(
                pcmFormat: AVAudioFormat(cmAudioFormatDescription: description), frameCapacity: AVAudioFrameCount(count)
              )
        else { return nil }
        buffer.frameLength = AVAudioFrameCount(count)
        guard CMSampleBufferCopyPCMDataIntoAudioBufferList(
            sample, at: 0, frameCount: count, into: buffer.mutableAudioBufferList
        ) == noErr else { return nil }
        return buffer
    }

    @discardableResult
    private static func prepare<Module: SpeechModule>(_ transcriber: Module) async throws -> (SpeechAnalyzer, AVAudioFormat) {
        if let assets = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
            try await assets.downloadAndInstall()
        }
        try Task.checkCancellation()
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
        else { throw Unavailable.audioFormat }

        let analyzer = SpeechAnalyzer(modules: [transcriber])
        try await analyzer.prepareToAnalyze(in: format)
        try Task.checkCancellation()
        return (analyzer, format)
    }

    private static func analyze<Module: SpeechModule, Audio: AsyncSequence & Sendable>(
        _ transcriber: Module,
        audio: Audio,
        update: @escaping @MainActor @Sendable (Update) async -> Void
    ) async throws where Module.Results.Element: RecognizedText, Audio.Element == AnalyzerInput {
        let (analyzer, format) = try await prepare(transcriber)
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

private actor RecordedSpeechInput {
    private let reader: AVAssetReader
    private let output: AVAssetReaderTrackOutput

    init(url: URL, floatPCM: Bool, window: PromptProgress.CaptureSpan?) async throws {
        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let track = try await asset.loadTracks(withMediaType: .audio).first
        else { throw PromptSpeech.Unavailable.sourceAudio }
        let reader = try AVAssetReader(asset: asset)
        if let window {
            reader.timeRange = CMTimeRange(
                start: CMTime(value: Int64(window.startMs), timescale: 1000),
                end: CMTime(value: Int64(window.endMs), timescale: 1000)
            )
        }
        var settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM]
        if floatPCM {
            settings[AVLinearPCMBitDepthKey] = 32
            settings[AVLinearPCMIsFloatKey] = true
            settings[AVLinearPCMIsNonInterleaved] = false
        }
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        guard reader.canAdd(output) else { throw PromptSpeech.Unavailable.sourceAudio }
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? PromptSpeech.Unavailable.sourceAudio }
        self.reader = reader
        self.output = output
    }

    func next() throws -> AnalyzerInput? {
        if Task.isCancelled {
            reader.cancelReading()
            throw CancellationError()
        }
        guard let sample = output.copyNextSampleBuffer() else {
            if reader.status == .failed { throw reader.error ?? PromptSpeech.Unavailable.sourceAudio }
            return nil
        }
        let time = sample.presentationTimeStamp
        guard time.isNumeric, time >= .zero, let audio = PromptSpeech.copyPCM(from: sample)
        else { throw PromptSpeech.Unavailable.sourceAudio }
        return AnalyzerInput(buffer: audio, bufferStartTime: time)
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

/// Holds a short portion of the live audio so an ambiguous cue can be checked
/// without opening or waiting for the recording file.
actor PromptAudioHistory {
    private struct Chunk {
        let input: AnalyzerInput
        let start: Double
        let end: Double
    }

    private var chunks: [Chunk] = []
    private var energy = AudioEnergy()
    private var usable = true

    func discardAudio() {
        chunks.removeAll()
        first = 0
    }

    func completedEnergy() -> AudioEnergy? {
        usable ? energy : nil
    }

    private var first = 0

    func retain(_ input: AnalyzerInput) -> AnalyzerInput {
        if usable { usable = SourceAudioActivity.append(input, to: &energy) }
        guard let start = input.bufferStartTime?.seconds, start.isFinite else { return input }
        let end = start + Double(input.buffer.frameLength) / input.buffer.format.sampleRate
        chunks.append(Chunk(input: input, start: start, end: end))
        while first < chunks.count, chunks[first].end < end - 35 { first += 1 }
        if first >= 256 {
            chunks.removeFirst(first)
            first = 0
        }
        return input
    }

    func audio(for span: PromptProgress.CaptureSpan) -> AsyncStream<AnalyzerInput>? {
        let start = Double(span.startMs) / 1000
        let end = Double(span.endMs) / 1000
        let window = chunks[first...].filter { $0.end > start && $0.start < end }
        guard let head = window.first, let tail = window.last,
              head.start <= start + 0.12, tail.end >= end - 0.15,
              zip(window, window.dropFirst()).allSatisfy({ $1.start - $0.end < 0.10 })
        else { return nil }

        return AsyncStream { continuation in
            for chunk in window { continuation.yield(chunk.input) }
            continuation.finish()
        }
    }
}
