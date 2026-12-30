import AVFoundation
import Combine
import Foundation
import OSLog
import RecorderCore
import Speech
import VideoToolbox

struct CapturedMedia: Sendable {
    let durationMs: Int
    let hasSourceTiming: Bool
    let warning: String?
}

@MainActor
final class MediaCapture: NSObject, ObservableObject {
    var session: AVCaptureSession { worker.session }
    @Published private(set) var previewing = false
    var onFinish: ((Result<CapturedMedia, Error>) -> Void)?

    private let worker = CaptureWorker()
    var stats: CameraStats { worker.videoTap.stats }
    lazy var frames = CameraFrames(tap: worker.videoTap)
    @Published private(set) var resolution = UserDefaults.standard.string(forKey: "cameraResolution") ?? ""
    @Published private(set) var sizes: [VideoSize] = []
    @Published private(set) var negotiated = ""
    var formatNote: String {
        let requested = resolution.isEmpty ? "Highest" : resolution
        let expected = VideoSize.ranked(sizes, preference: resolution).first?.label
        let reason = expected != negotiated ? " · Capture pipeline limit" :
            (!resolution.isEmpty && resolution != negotiated ? " · Requested size unavailable" : "")
        return "Requested: \(requested) · Active: \(negotiated)\(reason)"
    }

    private let videoDevices = AVCaptureDevice.DiscoverySession(
        deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera, .deskViewCamera],
        mediaType: .video, position: .unspecified)
    private let audioDevices = AVCaptureDevice.DiscoverySession(
        deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified)
    private var observations = Set<AnyCancellable>()
    @Published private(set) var cameras = InputChoice()
    @Published var microphones = InputChoice()
    @Published var interruption: String?
    var cameraID: String { cameras.selected }

    func deviceName(_ id: String, among inputs: InputChoice) -> String {
        guard let device = AVCaptureDevice(uniqueID: id) else { return "Unavailable" }
        let name = device.localizedName
        let duplicates = inputs.ids.contains { $0 != id && AVCaptureDevice(uniqueID: $0)?.localizedName == name }
        if device.deviceType == .deskViewCamera { return "\(name) · Desk View" }
        return duplicates ? "\(name) · \(id.suffix(6))" : name
    }

    override init() {
        super.init()
        for discovery in [videoDevices, audioDevices] {
            discovery.publisher(for: \.devices).sink { [weak self] _ in
                Task { @MainActor in self?.refreshInputs() }
            }.store(in: &observations)
        }
        NotificationCenter.default.publisher(for: AVCaptureDevice.wasDisconnectedNotification)
            .sink { [weak self] event in
                guard let id = (event.object as? AVCaptureDevice)?.uniqueID else { return }
                Task { @MainActor in self?.refreshInputs(disconnected: id) }
            }.store(in: &observations)
        refreshInputs()
    }

    private func refreshInputs(disconnected: String? = nil) {
        let video = videoDevices.devices.filter(\.isConnected).map(\.uniqueID)
        let audio = audioDevices.devices.filter(\.isConnected).map(\.uniqueID)
        let lostCamera = (previewing || wantsPreview) && (cameraID == disconnected || !video.contains(cameraID))
        let lostMic = recordingID != nil && !microphones.selected.isEmpty && (microphones.selected == disconnected || !audio.contains(microphones.selected))
        if lostCamera || lostMic {
            interruption = (lostCamera ? "Camera" : "Microphone") + " disconnected."
                + (recordingID == nil ? " Turn the camera on again to resume preview." : " Recording interrupted. Review the saved media.")
            if lostCamera { stopPreview() }
            stop()
        }
        cameras.refresh(video, defaultID: AVCaptureDevice.default(for: .video)?.uniqueID, locked: recordingID != nil)
        microphones.refresh(audio, defaultID: AVCaptureDevice.default(for: .audio)?.uniqueID, locked: recordingID != nil)
    }
    @Published private(set) var supportsEffects = false
    @Published var effects = CameraEffects() {
        didSet { frames.update(effects, photo: photo) }
    }
    private var photo: Data?
    var hasPhoto: Bool { photo != nil }
    var recordingVideo: Bool { recordingID != nil }

    func setPhoto(_ data: Data) {
        photo = data
        effects.background = .image
    }

    func saveEffects(in directory: URL) throws {
        guard !effects.enabled || (supportsEffects && frames.ready) else {
            throw RecorderError.invalidTake("Wait for the camera preview or reset effects before recording.")
        }
        try effects.save(in: directory, photo: photo)
    }

    func selectCamera(_ id: String, size: String? = nil) async throws {
        guard previewing, recordingID == nil, previewRequest == nil else { throw CaptureError.busy }
        let request = UUID()
        previewRequest = request
        defer { if previewRequest == request { previewRequest = nil } }
        let status = try await worker.enablePreview(id: id, preference: size ?? resolution)
        guard previewRequest == request else { throw CancellationError() }
        if let size {
            resolution = size
            UserDefaults.standard.set(size, forKey: "cameraResolution")
        }
        updateCamera(status)
    }

    private func updateCamera(_ status: CaptureWorker.PreviewStatus) {
        stats.label = ""
        sizes = status.sizes
        negotiated = status.active
        cameras.selected = status.id
        supportsEffects = status.canRender
        if !supportsEffects { effects = CameraEffects() }
        else { frames.update(effects, photo: photo, resetImage: true) }
    }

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
        interruption = nil
        let status = try await worker.enablePreview(id: cameraID.isEmpty ? nil : cameraID, preference: resolution)
        guard previewRequest == request else { throw CancellationError() }
        updateCamera(status)
        wantsPreview = true
        previewing = true
    }

    func start(mode: RecordingMode, to url: URL) async throws -> AsyncStream<AnalyzerInput>? {
        guard recordingID == nil, previewRequest == nil else { throw CaptureError.busy }
        let id = UUID()
        let video = mode == .video
        if video, !previewing { throw CaptureError.cameraPreviewUnavailable }
        interruption = nil
        recordingID = id
        stopRequested = false

        let audio: AsyncStream<AnalyzerInput>?
        do {
            try await authorize(.audio)
            try Task.checkCancellation()
            guard !stopRequested else { throw CancellationError() }
            if microphones.selected.isEmpty {
                refreshInputs()
                guard !microphones.selected.isEmpty else { throw CaptureError.unavailable("Microphone") }
            }
            let started = try await worker.start(id: id, video: video, microphoneID: microphones.selected, url: url) { [weak self] result, restoringPreview in
                Task { @MainActor in
                    self?.receivedFinish(id: id, result: result, restoringPreview: restoringPreview)
                }
            }
            audio = started.audio
            if video { stats.label = ""; negotiated = started.active }
            if video, effects.enabled, !started.canRender { frames.failed = true }
        } catch {
            recordingID = nil
            refreshInputs()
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
        if !capturingVideo { frames.update(CameraEffects(), photo: nil) }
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
        if previewing {
            frames.update(effects, photo: photo)
            Task {
                let active = try? await worker.previewSize()
                if previewing, recordingID == nil, let active { negotiated = active }
            }
        }
        refreshInputs()
        if case let .success(media) = result, let warning = media.warning { interruption = warning }
        onFinish?(result)
    }
}

// The queue owns all session configuration and output state. The UI only gives
// the stable session reference to AVCaptureVideoPreviewLayer.
private final class CaptureWorker: @unchecked Sendable {
    private static let logger = Logger(subsystem: "com.boringvideostudio.narration-recorder", category: "capture")

    let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "NarrationRecorder.capture", qos: .userInitiated)
    let videoTap = CameraTap()
    private var videoOutput: AVCaptureVideoDataOutput?
    private var preferredMicrophoneID: String?
    private var encoderSupport: [VideoSize: Bool] = [:]

    private func supportsH264(_ size: VideoSize) -> Bool {
        if let supported = encoderSupport[size] { return supported }
        var encoder: VTCompressionSession?
        let status = VTCompressionSessionCreate(
            allocator: nil, width: Int32(size.width), height: Int32(size.height),
            codecType: kCMVideoCodecType_H264, encoderSpecification: nil,
            imageBufferAttributes: nil, compressedDataAllocator: nil,
            outputCallback: nil, refcon: nil, compressionSessionOut: &encoder)
        if let encoder { VTCompressionSessionInvalidate(encoder) }
        encoderSupport[size] = status == noErr
        return status == noErr
    }

    private var preference = ""
    private var sizes: [VideoSize] = []
    private var activeSize: String { camera.map { $0.device.activeFormat.videoSize.label } ?? "" }
    private var preferredCameraID: String?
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

    struct PreviewStatus: Sendable {
        let id: String
        let canRender: Bool
        let sizes: [VideoSize]
        let active: String
    }

    func previewSize() async throws -> String {
        try await onQueue { $0.activeSize }
    }

    func enablePreview(id: String?, preference: String) async throws -> PreviewStatus {
        try await onQueue { worker in
            guard worker.recording == nil else { throw CaptureError.busy }
            if let id, AVCaptureDevice(uniqueID: id)?.isConnected != true { throw CaptureError.unavailable("Camera") }
            let oldSize = worker.preference
            worker.preference = preference
            let previous = worker.preferredCameraID
            worker.preferredCameraID = id ?? AVCaptureDevice.default(for: .video)?.uniqueID
            do {
                try worker.connect(video: true, output: nil)
                worker.wantsPreview = true
                return PreviewStatus(id: worker.camera?.device.uniqueID ?? "",
                                     canRender: worker.videoOutput?.connection(with: .video)?.isActive == true,
                                     sizes: worker.sizes, active: worker.activeSize)
            } catch {
                worker.preference = oldSize
                worker.preferredCameraID = previous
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
        microphoneID: String,
        url: URL,
        complete: @escaping @Sendable (Result<CapturedMedia, Error>, Bool) -> Void
    ) async throws -> (audio: AsyncStream<AnalyzerInput>?, canRender: Bool, active: String) {
        try await onQueue { worker in
            guard worker.recording == nil else { throw CaptureError.busy }
            if video, !worker.wantsPreview || !worker.session.isRunning || worker.camera?.device.isConnected != true {
                throw CaptureError.cameraPreviewUnavailable
            }
            guard url.isFileURL, !FileManager.default.fileExists(atPath: url.path) else {
                throw CaptureError.invalidDestination
            }

            worker.preferredMicrophoneID = microphoneID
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
                // Audio delivery for follow-along is optional. Keep the primary file output
                // usable even on devices that cannot run both outputs together.
                do {
                    try worker.connect(video: video, output: fileOutput, speech: tap)
                    guard fileOutput.connection(with: .audio)?.isActive == true else {
                        throw CaptureError.unavailable("Microphone connection")
                    }
                } catch where worker.promptOutput != nil {
                    try worker.connect(video: video, output: fileOutput)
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
            let canRender = worker.videoOutput?.connection(with: .video)?.isActive == true
            if worker.promptOutput?.connection(with: .audio)?.isActive == true { return (tap.stream, canRender, worker.activeSize) }
            tap.finish()
            return (nil, canRender, worker.activeSize)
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

    // Some combinations only fail after committing the graph. Retry before
    // opening the file, never switch the camera or change a running take.
    private func connect(video: Bool, output: AVCaptureFileOutput?, speech: PromptAudioTap? = nil) throws {
        var index = 0
        while true {
            do {
                try configure(video: video, audio: output != nil, output: output, speech: speech, sizeIndex: index)
                try startSession()
                if video, let output, output.connection(with: .video)?.isActive != true {
                    throw CaptureError.unavailable("Camera connection")
                }
                return
            } catch {
                guard video, camera?.device.isConnected == true,
                      index + 1 < VideoSize.ranked(sizes, preference: preference).count else { throw error }
                switch error {
                case CaptureError.sessionFailed, CaptureError.unavailable("Camera connection"),
                     CaptureError.unavailable("Recording output"):
                    index += 1
                default: throw error
                }
            }
        }
    }

    private func configure(
        video: Bool, audio: Bool, output newOutput: AVCaptureFileOutput?, speech: PromptAudioTap? = nil, sizeIndex: Int = 0
    ) throws {
        session.beginConfiguration()
        defer { session.commitConfiguration() }

        if let videoOutput {
            videoOutput.setSampleBufferDelegate(nil, queue: nil)
            session.removeOutput(videoOutput)
            self.videoOutput = nil
        }
        if let output {
            session.removeOutput(output)
            self.output = nil
        }
        if let promptOutput {
            promptOutput.setSampleBufferDelegate(nil, queue: nil)
            session.removeOutput(promptOutput)
            self.promptOutput = nil
            if promptTap !== speech { promptTap?.finish() }
            promptTap = nil
        }
        if !audio, let microphone {
            session.removeInput(microphone)
            self.microphone = nil
        }
        if let camera, !video || preferredCameraID != camera.device.uniqueID || !camera.device.isConnected {
            session.removeInput(camera)
            self.camera = nil
        }

        if video, camera == nil {
            camera = try addInput(.video, name: "Camera")
            preferredCameraID = camera?.device.uniqueID
        }
        if audio, microphone == nil { microphone = try addInput(.audio, name: "Microphone") }
        if video, let device = camera?.device {
            let formats = device.formats.filter { !$0.videoSupportedFrameRateRanges.isEmpty }
            sizes = VideoSize.ranked(formats.map(\.videoSize)).filter(supportsH264)
            guard let size = VideoSize.ranked(sizes, preference: preference).dropFirst(sizeIndex).first,
                  let format = formats.first(where: { $0.videoSize == size }) else {
                throw CaptureError.unavailable("Compatible video format")
            }
            try device.lockForConfiguration()
            defer { device.unlockForConfiguration() }
            device.activeFormat = format
        }
        if let newOutput {
            guard session.canAddOutput(newOutput) else { throw CaptureError.unavailable("Recording output") }
            session.addOutput(newOutput)
            output = newOutput
        }
        if !video, session.canSetSessionPreset(.high) { session.sessionPreset = .high }
        if let speech {
            let output = AVCaptureAudioDataOutput()
            if session.canAddOutput(output) {
                output.setSampleBufferDelegate(speech, queue: queue)
                session.addOutput(output)
                promptOutput = output
                promptTap = speech
            }
        }
        if video {
            // Install preview last so file recording and the microphone have priority.
            let frames = AVCaptureVideoDataOutput()
            frames.alwaysDiscardsLateVideoFrames = true
            if session.canAddOutput(frames) {
                session.addOutput(frames)
                frames.setSampleBufferDelegate(videoTap, queue: videoTap.queue)
                videoOutput = frames
            }
            for connection in [videoOutput?.connection(with: .video), newOutput?.connection(with: .video)].compactMap({ $0 }) {
                if connection.isVideoRotationAngleSupported(0) { connection.videoRotationAngle = 0 }
                if connection.isVideoMirroringSupported {
                    connection.automaticallyAdjustsVideoMirroring = false
                    connection.isVideoMirrored = false
                }
            }
        }
    }

    private func addInput(_ type: AVMediaType, name: String) throws -> AVCaptureDeviceInput {
        let id = type == .video ? preferredCameraID : preferredMicrophoneID
        guard let id, let device = AVCaptureDevice(uniqueID: id), device.isConnected, device.hasMediaType(type) else {
            throw CaptureError.unavailable(name)
        }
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
                try connect(video: true, output: nil)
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
                    var warning: String?
                    if let error = error as NSError?,
                       error.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool != true {
                        let failure = CaptureError.outputFailed(error, video: recording.video)
                        Self.logger.error("\(failure.diagnosticCode, privacy: .public)")
                        // Some unplugged devices still finalize a readable prefix.
                        warning = failure.localizedDescription + " Recovered partial media. Review the ending."
                    }
                    let duration = try await Self.recordedDuration(url: url, video: recording.video)
                    result = .success(CapturedMedia(
                        durationMs: duration,
                        hasSourceTiming: recording.startPTS != nil && !recording.usedUntimedAudio && !recording.wasPaused && warning == nil,
                        warning: warning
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

private extension AVCaptureDevice.Format {
    var videoSize: VideoSize {
        let dimensions = formatDescription.dimensions
        return VideoSize(Int(dimensions.width), Int(dimensions.height))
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
