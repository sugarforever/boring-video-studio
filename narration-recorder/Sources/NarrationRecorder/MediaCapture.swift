import AVFoundation
import Combine
import Foundation
import OSLog
import RecorderCore
import Speech

struct CapturedMedia: Sendable {
    let durationMs: Int
    let hasSourceTiming: Bool
}

@MainActor
final class MediaCapture: NSObject, ObservableObject {
    var session: AVCaptureSession { worker.session }
    @Published private(set) var previewing = false
    var onFinish: ((Result<CapturedMedia, Error>) -> Void)?

    private let worker = CaptureWorker()
    private var previewRequest: UUID?
    private var wantsPreview = false
    private var recordingID: UUID?
    private var capturingVideo = false
    private var recordingSubmitted = false
    private var stopRequested = false
    private var earlyFinish: (Result<CapturedMedia, Error>, Bool)?

    func preparePreview() async throws {
        guard recordingID == nil, previewRequest == nil else { throw CaptureError.busy }
        if previewing { return }
        let request = UUID()
        previewRequest = request
        defer {
            if previewRequest == request { previewRequest = nil }
        }

        try await authorize(.video)
        try Task.checkCancellation()
        guard previewRequest == request else { throw CancellationError() }
        try await worker.enablePreview()
        guard previewRequest == request else { throw CancellationError() }
        wantsPreview = true
        previewing = true
    }

    func start(mode: RecordingMode, to url: URL) async throws -> AsyncStream<AnalyzerInput>? {
        guard recordingID == nil, previewRequest == nil else { throw CaptureError.busy }
        let id = UUID()
        let video = mode == .video
        if video, !previewing { throw CaptureError.cameraPreviewUnavailable }
        recordingID = id
        stopRequested = false

        let audio: AsyncStream<AnalyzerInput>?
        do {
            try await authorize(.audio)
            try Task.checkCancellation()
            guard !stopRequested else { throw CancellationError() }
            audio = try await worker.start(id: id, video: video, url: url) { [weak self] result, restoringPreview in
                Task { @MainActor in
                    self?.receivedFinish(id: id, result: result, restoringPreview: restoringPreview)
                }
            }
        } catch {
            recordingID = nil
            if case CaptureError.cameraPreviewUnavailable = error { stopPreview() }
            throw error
        }

        recordingSubmitted = true
        capturingVideo = video
        previewing = video
        if let (result, restoringPreview) = earlyFinish {
            earlyFinish = nil
            Task { finish(result: result, restoringPreview: restoringPreview) }
        } else if stopRequested {
            worker.stop()
        }
        return audio
    }

    func pause() {
        guard recordingSubmitted, !stopRequested else { return }
        worker.setPaused(true)
    }

    func resume() {
        guard recordingSubmitted, !stopRequested else { return }
        worker.setPaused(false)
    }

    func stop() {
        guard recordingID != nil, !stopRequested else { return }
        stopRequested = true
        if recordingSubmitted { worker.stop() }
    }

    func stopPreview() {
        previewRequest = nil
        wantsPreview = false
        if !capturingVideo { previewing = false }
        worker.disablePreview()
    }

    private func authorize(_ type: AVMediaType) async throws {
        let granted: Bool
        switch AVCaptureDevice.authorizationStatus(for: type) {
        case .authorized:
            granted = true
        case .notDetermined:
            granted = await AVCaptureDevice.requestAccess(for: type)
        default:
            granted = false
        }
        guard granted else { throw CaptureError.permission(type == .video ? "Camera" : "Microphone") }
    }

    private func receivedFinish(id: UUID, result: Result<CapturedMedia, Error>, restoringPreview: Bool) {
        guard recordingID == id else { return }
        guard recordingSubmitted else {
            earlyFinish = (result, restoringPreview)
            return
        }
        finish(result: result, restoringPreview: restoringPreview)
    }

    private func finish(result: Result<CapturedMedia, Error>, restoringPreview: Bool) {
        recordingID = nil
        recordingSubmitted = false
        capturingVideo = false
        wantsPreview = wantsPreview && restoringPreview
        previewing = wantsPreview
        onFinish?(result)
    }
}

// The queue owns all session configuration and output state. The UI only gives
// the stable session reference to AVCaptureVideoPreviewLayer.
private final class CaptureWorker: @unchecked Sendable {
    private static let logger = Logger(subsystem: "com.boringvideostudio.narration-recorder", category: "capture")

    let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "NarrationRecorder.capture", qos: .userInitiated)
    private var camera: AVCaptureDeviceInput?
    private var microphone: AVCaptureDeviceInput?
    private var output: AVCaptureFileOutput?
    private var promptOutput: AVCaptureAudioDataOutput?
    private var promptTap: PromptAudioTap?
    private var recording: ActiveRecording?
    private var wantsPreview = false
    private var observers: [NSObjectProtocol] = []

    private struct ActiveRecording {
        let id: UUID
        let video: Bool
        let delegate: FileDelegate
        let complete: @Sendable (Result<CapturedMedia, Error>, Bool) -> Void
        var stopping = false
        var paused = false
        var startPTS: CMTime?
        var usedUntimedAudio = false
        var wasPaused = false
        var preRollPTS: CMTime?
    }

    init() {
        let center = NotificationCenter.default
        for name in [AVCaptureSession.wasInterruptedNotification, AVCaptureSession.runtimeErrorNotification] {
            observers.append(center.addObserver(forName: name, object: session, queue: nil) { [weak self] _ in
                self?.stop()
            })
        }
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    func enablePreview() async throws {
        try await onQueue { worker in
            guard worker.recording == nil else { throw CaptureError.busy }
            do {
                try worker.configure(video: true, audio: false, output: nil)
                try worker.startSession()
                worker.wantsPreview = true
            } catch {
                worker.restorePreview()
                throw error
            }
        }
    }

    func disablePreview() {
        queue.async {
            self.wantsPreview = false
            if self.output == nil { self.restorePreview() }
        }
    }

    func start(
        id: UUID,
        video: Bool,
        url: URL,
        complete: @escaping @Sendable (Result<CapturedMedia, Error>, Bool) -> Void
    ) async throws -> AsyncStream<AnalyzerInput>? {
        try await onQueue { worker in
            guard worker.recording == nil else { throw CaptureError.busy }
            if video, !worker.wantsPreview || !worker.session.isRunning || worker.camera?.device.isConnected != true {
                throw CaptureError.cameraPreviewUnavailable
            }
            guard url.isFileURL, !FileManager.default.fileExists(atPath: url.path) else {
                throw CaptureError.invalidDestination
            }

            let fileOutput: AVCaptureFileOutput
            if video {
                fileOutput = AVCaptureMovieFileOutput()
            } else {
                guard AVCaptureAudioFileOutput.availableOutputFileTypes().contains(.wav) else {
                    throw CaptureError.waveUnavailable
                }
                fileOutput = AVCaptureAudioFileOutput()
            }

            let tap = PromptAudioTap { [weak worker] presentationTime in
                guard let worker, let recording = worker.recording, recording.id == id,
                      !recording.paused, !recording.stopping, worker.output?.isRecording == true
                else { return nil }
                guard let start = recording.startPTS, !recording.usedUntimedAudio else {
                    // A missing file start timestamp still allows follow-along without source-time edits.
                    if !recording.usedUntimedAudio {
                        let first = recording.preRollPTS ?? presentationTime
                        worker.recording?.preRollPTS = first
                        if (presentationTime - first).seconds < 0.25 { return nil }
                        worker.recording?.usedUntimedAudio = true
                    }
                    return .invalid
                }
                let time = presentationTime - start
                return time.isNumeric && time >= .zero ? time : nil
            }
            do {
                try worker.configure(video: video, audio: true, output: fileOutput, speech: tap)
                // Audio delivery for follow-along is optional. Keep the primary file output
                // usable even on devices that cannot run both outputs together.
                do {
                    try worker.startSession()
                    guard fileOutput.connection(with: .audio)?.isActive == true else {
                        throw CaptureError.unavailable("Microphone connection")
                    }
                } catch where worker.promptOutput != nil {
                    try worker.configure(video: video, audio: true, output: fileOutput)
                    try worker.startSession()
                }
                guard fileOutput.connection(with: .audio)?.isActive == true else {
                    throw CaptureError.unavailable("Microphone connection")
                }
                if let movie = fileOutput as? AVCaptureMovieFileOutput {
                    guard let connection = movie.connection(with: .video), connection.isActive else {
                        throw CaptureError.unavailable("Camera connection")
                    }
                    movie.setOutputSettings([AVVideoCodecKey: AVVideoCodecType.h264.rawValue], for: connection)
                }
            } catch {
                worker.restorePreview()
                throw error
            }

            let delegate = FileDelegate(start: { [weak worker] time in
                guard let worker else { return }
                worker.queue.async {
                    guard worker.recording?.id == id else { return }
                    worker.recording?.startPTS = time.isNumeric ? time : nil
                }
            }, finish: { [weak worker] url, error in
                worker?.fileFinished(id: id, url: url, error: error)
            })
            worker.recording = ActiveRecording(id: id, video: video, delegate: delegate, complete: complete)
            if let audio = fileOutput as? AVCaptureAudioFileOutput {
                audio.startRecording(to: url, outputFileType: .wav, recordingDelegate: delegate)
            } else {
                fileOutput.startRecording(to: url, recordingDelegate: delegate)
            }
            if worker.promptOutput?.connection(with: .audio)?.isActive == true { return tap.stream }
            tap.finish()
            return nil
        }
    }

    func setPaused(_ paused: Bool) {
        queue.async {
            guard let recording = self.recording, !recording.stopping, recording.paused != paused else { return }
            self.recording?.paused = paused
            if paused {
                self.recording?.wasPaused = true
                self.output?.pauseRecording()
            } else {
                self.output?.resumeRecording()
            }
        }
    }

    func stop() {
        queue.async {
            guard self.recording?.stopping == false else { return }
            self.recording?.stopping = true
            self.promptTap?.finish()
            self.output?.stopRecording()
        }
    }

    private func configure(
        video: Bool, audio: Bool, output newOutput: AVCaptureFileOutput?, speech: PromptAudioTap? = nil
    ) throws {
        session.beginConfiguration()
        defer { session.commitConfiguration() }

        if let output {
            session.removeOutput(output)
            self.output = nil
        }
        if let promptOutput {
            promptOutput.setSampleBufferDelegate(nil, queue: nil)
            session.removeOutput(promptOutput)
            self.promptOutput = nil
            promptTap?.finish()
            promptTap = nil
        }
        if !audio, let microphone {
            session.removeInput(microphone)
            self.microphone = nil
        }
        if !video, let camera {
            session.removeInput(camera)
            self.camera = nil
        }

        if video, camera == nil { camera = try addInput(.video, name: "Camera") }
        if audio, microphone == nil { microphone = try addInput(.audio, name: "Microphone") }
        if let newOutput {
            guard session.canAddOutput(newOutput) else { throw CaptureError.unavailable("Recording output") }
            session.addOutput(newOutput)
            output = newOutput
        }
        // Prefer a standard 720p capture format over the device's highest-quality preset.
        let preset: AVCaptureSession.Preset = newOutput is AVCaptureMovieFileOutput ? .hd1280x720 : .high
        if session.canSetSessionPreset(preset) {
            session.sessionPreset = preset
        } else if preset == .hd1280x720, session.canSetSessionPreset(.high) {
            session.sessionPreset = .high
        }
        if let speech {
            let output = AVCaptureAudioDataOutput()
            if session.canAddOutput(output) {
                output.setSampleBufferDelegate(speech, queue: queue)
                session.addOutput(output)
                promptOutput = output
                promptTap = speech
            }
        }
    }

    private func addInput(_ type: AVMediaType, name: String) throws -> AVCaptureDeviceInput {
        guard let device = AVCaptureDevice.default(for: type) else { throw CaptureError.unavailable(name) }
        let input = try AVCaptureDeviceInput(device: device)
        guard session.canAddInput(input) else { throw CaptureError.unavailable(name) }
        session.addInput(input)
        return input
    }

    private func startSession() throws {
        if !session.isRunning { session.startRunning() }
        guard session.isRunning else { throw CaptureError.sessionFailed }
    }

    @discardableResult
    private func restorePreview() -> Bool {
        if wantsPreview {
            do {
                try configure(video: true, audio: false, output: nil)
                try startSession()
                return true
            } catch {
                wantsPreview = false
            }
        }
        if session.isRunning { session.stopRunning() }
        try? configure(video: false, audio: false, output: nil)
        return false
    }

    private func fileFinished(id: UUID, url: URL, error: Error?) {
        queue.async {
            guard let recording = self.recording, recording.id == id else { return }
            let restoringPreview = self.restorePreview()
            Task {
                let result: Result<CapturedMedia, Error>
                do {
                    if let error = error as NSError?,
                       error.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool != true {
                        let failure = CaptureError.outputFailed(error, video: recording.video)
                        Self.logger.error("\(failure.diagnosticCode, privacy: .public)")
                        throw failure
                    }
                    let duration = try await Self.recordedDuration(url: url, video: recording.video)
                    result = .success(CapturedMedia(
                        durationMs: duration,
                        hasSourceTiming: recording.startPTS != nil && !recording.usedUntimedAudio && !recording.wasPaused
                    ))
                } catch {
                    result = .failure(error)
                }
                self.queue.async {
                    self.recording = nil
                    recording.complete(result, restoringPreview && self.wantsPreview)
                }
            }
        }
    }

    private static func recordedDuration(url: URL, video: Bool) async throws -> Int {
        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard try await !asset.loadTracks(withMediaType: .audio).isEmpty else {
            throw CaptureError.emptyRecording
        }
        if video, try await asset.loadTracks(withMediaType: .video).isEmpty {
            throw CaptureError.emptyRecording
        }
        let milliseconds = try await asset.load(.duration).seconds * 1_000
        guard let duration = Int(exactly: milliseconds.rounded()), duration > 0 else {
            throw CaptureError.emptyRecording
        }
        return duration
    }

    private func onQueue<T: Sendable>(_ action: @escaping @Sendable (CaptureWorker) throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                continuation.resume(with: Result { try action(self) })
            }
        }
    }
}

private final class FileDelegate: NSObject, AVCaptureFileOutputRecordingDelegate, Sendable {
    private let start: @Sendable (CMTime) -> Void
    private let finish: @Sendable (URL, Error?) -> Void

    init(start: @escaping @Sendable (CMTime) -> Void, finish: @escaping @Sendable (URL, Error?) -> Void) {
        self.start = start
        self.finish = finish
    }

    func fileOutput(
        _ output: AVCaptureFileOutput, didStartRecordingTo fileURL: URL,
        startPTS: CMTime, from connections: [AVCaptureConnection]
    ) {
        start(startPTS)
    }

    func fileOutput(
        _ output: AVCaptureFileOutput,
        didFinishRecordingTo outputFileURL: URL,
        from connections: [AVCaptureConnection],
        error: Error?
    ) {
        finish(outputFileURL, error)
    }
}

private enum CaptureError: LocalizedError {
    case busy
    case permission(String)
    case unavailable(String)
    case sessionFailed
    case waveUnavailable
    case invalidDestination
    case emptyRecording
    case cameraPreviewUnavailable
    case outputFailed(NSError, video: Bool)

    var diagnosticCode: String {
        guard case let .outputFailed(error, _) = self else { return "" }
        var codes = ["\(error.domain) \(error.code)"]
        if let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError {
            codes.append("\(underlying.domain) \(underlying.code)")
        }
        return codes.joined(separator: " / ")
    }

    var errorDescription: String? {
        switch self {
        case .busy: "A capture operation is already in progress."
        case let .permission(device): "\(device) access is required. Check System Settings > Privacy & Security."
        case let .unavailable(device): "\(device) is unavailable."
        case .sessionFailed: "The capture session could not start."
        case .waveUnavailable: "The capture session does not support WAV audio recording."
        case .invalidDestination: "Choose a new local file for the recording."
        case .emptyRecording: "The recording contains no usable media."
        case .cameraPreviewUnavailable: "The camera preview was interrupted. Turn the camera back on to record video, or start an audio recording."
        case let .outputFailed(error, video):
            "\(video ? "Video" : "Audio") could not be saved. \(error.localizedDescription) (\(diagnosticCode))"
        }
    }
}
