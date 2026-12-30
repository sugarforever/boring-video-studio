import AppKit
@preconcurrency import AVFoundation
import CoreImage
import RecorderCore
import SwiftUI
import UniformTypeIdentifiers

/// The SwiftUI reading pane does not subscribe to video frame updates.
@MainActor
final class CameraFrames: ObservableObject {
    @Published var image: CGImage?
    @Published var failed = false
    private var revision = UUID()
    private var lastFrameTime: TimeInterval?
    var ready: Bool {
        guard !failed, let lastFrameTime else { return false }
        return CACurrentMediaTime() - lastFrameTime < 2
    }
    private let tap: CameraTap

    init(tap: CameraTap) { self.tap = tap }

    func update(_ effects: CameraEffects, photo: Data?, resetImage: Bool = false) {
        revision = UUID()
        lastFrameTime = nil
        // Keep the last rendered frame during slider drags. A configuration
        // becomes recordable only after its own first successful frame.
        if resetImage || !effects.enabled { image = nil }
        failed = false
        tap.update(effects, photo: photo) { [weak self, revision] frame in
            guard let self, revision == self.revision else { return }
            self.image = frame
            self.lastFrameTime = frame == nil ? nil : CACurrentMediaTime()
            self.failed = frame == nil
        }
    }
}

/// All mutable renderer state lives on a late-frame-dropping queue. Never wait for
/// segmentation from the audio, file recorder or user interface queues.
final class CameraTap: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
    let queue = DispatchQueue(label: "NarrationRecorder.cameraPreview", qos: .userInitiated)
    private var renderer: CameraRenderer?
    private var deliver: (@MainActor @Sendable (CGImage?) -> Void)?
    private var nextFrame = 0.0

    func update(_ effects: CameraEffects, photo: Data?, deliver: @escaping @MainActor @Sendable (CGImage?) -> Void) {
        queue.async {
            self.renderer = nil
            self.deliver = deliver
            self.nextFrame = 0
            guard effects.enabled else { return }
            do { self.renderer = try CameraRenderer(effects, photo: photo) }
            catch { Task { @MainActor in deliver(nil) } }
        }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        let start = CACurrentMediaTime()
        guard let renderer, let deliver, start >= nextFrame, let buffer = sample.imageBuffer else { return }
        let result = autoreleasepool { () -> CGImage? in
            guard let image = try? renderer.render(CIImage(cvPixelBuffer: buffer)) else { return nil }
            return CameraRenderer.context.createCGImage(image, from: image.extent)
        }
        // Keep GPU and CPU headroom on devices where person masks are expensive.
        nextFrame = start + max(1.0 / 24, (CACurrentMediaTime() - start) * 1.35)
        if result == nil { self.renderer = nil }
        Task { @MainActor in deliver(result) }
    }
}

struct CameraPreview: View {
    @ObservedObject var capture: MediaCapture
    @ObservedObject private var frames: CameraFrames

    init(capture: MediaCapture) {
        self.capture = capture
        frames = capture.frames
    }

    var body: some View {
        ZStack {
            Color.black
            if capture.effects.enabled {
                if frames.failed || !capture.supportsEffects {
                    Text("Effects preview unavailable").foregroundStyle(.white)
                } else if let image = frames.image {
                    Image(decorative: image, scale: 1).resizable().scaledToFit()
                } else {
                    ProgressView().controlSize(.small)
                }
            } else {
                PreviewLayer(session: capture.session)
            }
        }
        .accessibilityLabel("Live camera preview")
    }
}

struct CameraPreviewSheet: View {
    @ObservedObject var capture: MediaCapture
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?
    @State private var switching = false
    @State private var cameras: [AVCaptureDevice] = []
    @State private var loading = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Camera").font(.system(size: 23, weight: .semibold))
                Spacer()
                ToolbarButton(title: "Close Preview", symbol: "checkmark", caption: "Done") { dismiss() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(switching || loading)
            }
            HStack(alignment: .top, spacing: 20) {
                CameraPreview(capture: capture).aspectRatio(16.0 / 9.0, contentMode: .fit)
                VStack(alignment: .leading, spacing: 12) {
                    Picker("Camera", selection: Binding(get: { capture.cameraID }, set: { selectCamera($0) })) {
                        ForEach(cameras, id: \.uniqueID) { device in
                            Text(device.localizedName).tag(device.uniqueID)
                        }
                    }
                    .labelsHidden()
                    .frame(maxWidth: .infinity)
                    Divider()
                    HStack {
                        Text("Appearance").fontWeight(.semibold)
                        Spacer()
                        Button("Reset") { capture.effects = CameraEffects(); error = nil }
                            .buttonStyle(.plain)
                            .disabled(!capture.effects.enabled)
                    }
                    Group {
                        level("Smooth", $capture.effects.smoothing)
                        level("Brighten", $capture.effects.exposure)
                        level("Warmth", $capture.effects.warmth)
                        Divider()
                        Text("Background").fontWeight(.semibold)
                        Picker("Background", selection: Binding(get: { capture.effects.background }, set: { selectBackground($0) })) {
                            Text("Off").tag(CameraEffects.Background.off)
                            Text("Blur").tag(CameraEffects.Background.blur)
                            Text("Image").tag(CameraEffects.Background.image)
                        }.labelsHidden().pickerStyle(.segmented)
                        Button { pickPhoto() } label: { Label("Choose Image…", systemImage: "photo") }
                    }
                    .disabled(!capture.supportsEffects)
                    Text(capture.supportsEffects ? "Effects apply to Edited. Original keeps the raw camera view." :
                        "This camera supports original video only.")
                        .font(.caption).foregroundStyle(muted).fixedSize(horizontal: false, vertical: true)
                    if let error { Text(error).font(.caption).foregroundStyle(signal) }
                }
                .frame(width: 224)
                .disabled(capture.recordingVideo || switching || loading)
            }
        }
        .padding(22)
        .frame(minWidth: 740, idealWidth: 990, maxWidth: 1200)
        .background(paper)
        .interactiveDismissDisabled(switching || loading)
        .onAppear {
            cameras = AVCaptureDevice.DiscoverySession(
                deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera, .deskViewCamera],
                mediaType: .video, position: .unspecified
            ).devices
        }
    }

    private func level(_ name: String, _ amount: Binding<Double>) -> some View {
        HStack(spacing: 7) {
            Text(name).frame(width: 54, alignment: .leading)
            Slider(value: amount, in: 0...1, step: 0.01).accessibilityLabel(name)
            Text(amount.wrappedValue.formatted(.percent.precision(.fractionLength(0))))
                .font(.caption.monospacedDigit()).frame(width: 34, alignment: .trailing)
        }
    }

    private func selectCamera(_ id: String) {
        switching = true
        error = nil
        Task {
            defer { switching = false }
            do { try await capture.selectCamera(id) }
            catch { self.error = error.localizedDescription }
        }
    }

    private func selectBackground(_ option: CameraEffects.Background) {
        if option == .image && !capture.hasPhoto { pickPhoto() }
        else { capture.effects.background = option }
    }

    private func pickPhoto() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.canChooseDirectories = false
        guard panel.runModal() == .OK, let url = panel.url else { return }
        loading = true
        error = nil
        Task {
            defer { loading = false }
            do {
                let photo = try await Task.detached { try CameraEffects.resizedPhoto(at: url) }.value
                capture.setPhoto(photo)
            } catch { self.error = error.localizedDescription }
        }
    }
}
