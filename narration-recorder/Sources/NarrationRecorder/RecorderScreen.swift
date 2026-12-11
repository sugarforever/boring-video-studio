import AppKit
import AVKit
import RecorderCore
import SwiftUI

let paper = Color(red: 0.97, green: 0.97, blue: 0.95)
let ink = Color(red: 0.09, green: 0.09, blue: 0.08)
let muted = Color(red: 0.35, green: 0.35, blue: 0.32)
let grid = Color(red: 0.81, green: 0.81, blue: 0.77)
let signal = Color(red: 0.77, green: 0.14, blue: 0.10)

struct RecorderScreen: View {
    @ObservedObject var model: RecorderModel
    @ObservedObject private var capture: MediaCapture
    @FocusState private var scriptFocused: Bool
    @State private var showingAgentGuide = false

    init(model: RecorderModel) {
        self.model = model
        self.capture = model.capture
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider().overlay(grid)
            GeometryReader { area in
                HStack(spacing: 0) {
                    scriptPane
                        .frame(maxWidth: .infinity)
                    Rectangle().fill(grid).frame(width: 1)
                    mediaPane
                        .frame(width: showsVideoPreview ? floor(area.size.width * 0.45) : 282)
                }
            }
            Divider().overlay(grid)
            if let error = model.alertText {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(signal)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 28)
                    .padding(.top, 12)
                    .textSelection(.enabled)
            }
            footer
        }
        .background(paper)
        .foregroundStyle(ink)
        .tint(signal)
        .onDisappear { model.windowDidClose() }
        .sheet(isPresented: $model.showLargePreview) { CameraPreviewSheet(capture: capture) }
        .sheet(isPresented: $model.showLibrary) { RecordingLibraryView(model: model) }
        .sheet(isPresented: $showingAgentGuide) { AgentConnectionGuide() }
    }

    private var header: some View {
        HStack(alignment: .bottom, spacing: 20) {
            Text(model.title)
                .font(.system(size: 38, weight: .semibold))
                .tracking(-1.6)
                .lineLimit(1)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 10)
            HStack(spacing: 8) {
                ToolbarButton(title: "Connect an Agent", symbol: "link") { showingAgentGuide = true }
                ToolbarButton(title: "Projects", symbol: "archivebox") { model.browseProjects() }
                ToolbarButton(title: "New", symbol: "plus") { model.newDraft() }
            }
            .disabled(model.busy || model.previewBusy)
        }
        .padding(.horizontal, 28)
        .padding(.top, 29)
        .padding(.bottom, 22)
    }

    private var scriptPane: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                sectionTitle("Script")
                Spacer()
                if model.busy, model.promptProgress != nil {
                    switch model.promptState {
                    case .preparing:
                        Text("Preparing speech recognition…")
                            .font(.system(size: 12))
                            .foregroundStyle(muted)
                    case .ready:
                        Text("Live Follow-Along")
                            .font(.system(size: 12))
                            .foregroundStyle(muted)
                    case .unavailable:
                        Text("Follow-along unavailable. Scroll to keep reading.")
                            .font(.system(size: 12))
                            .foregroundStyle(muted)
                    }
                } else {
                    ToolbarButton(title: "Import", symbol: "arrow.down.doc") { model.importScript() }
                        .disabled(model.busy)
                }
            }

            if let notice = model.retakeNotice {
                Label {
                    Text(notice.confirmed ? "Retake detected · \(notice.line)" : "Possible retake · \(notice.line)")
                        .lineLimit(1)
                } icon: {
                    Image(systemName: "arrow.uturn.backward")
                }
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(notice.confirmed ? signal : muted)
                .accessibilityLabel(notice.confirmed ? "Retake detected. \(notice.line)" : "Possible retake. \(notice.line)")
            }

            ZStack(alignment: .topLeading) {
                if model.busy, let progress = model.promptProgress {
                    PromptReadingView(progress: progress, highlighting: model.promptState != .unavailable)
                } else if model.busy {
                    ScrollView {
                        Text(model.draft)
                            .font(.system(size: 27, weight: .regular))
                            .lineSpacing(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(19)
                            .textSelection(.enabled)
                    }
                    .accessibilityLabel("Script")
                } else {
                    TextEditor(text: $model.draft)
                        .font(.system(size: 24))
                        .lineSpacing(9)
                        .scrollContentBackground(.hidden)
                        .padding(14)
                        .focused($scriptFocused)
                        .accessibilityLabel("Script")
                    if model.draft.isEmpty {
                        Text("Paste or type your script")
                            .font(.system(size: 23))
                            .foregroundStyle(muted)
                            .padding(.top, 20)
                            .padding(.leading, 19)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
            }
            .background(.white.opacity(0.68))
            .overlay(Rectangle().strokeBorder(scriptFocused ? ink : grid, lineWidth: 1).allowsHitTesting(false))
        }
        .padding(.horizontal, 28)
        .padding(.vertical, 22)
    }

    private var showsVideoPreview: Bool {
        model.previewTake.map { $0.mode == .video } ?? capture.previewing
    }

    private var mediaPane: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let take = model.previewTake, let player = model.player {
                HStack {
                    sectionTitle("Playback")
                    Spacer()
                    ToolbarButton(title: "Back", symbol: "arrow.uturn.backward") { model.dismissPlayback() }
                }
                if let edit = model.edits[take.id] {
                    Picker("Playback version", selection: Binding(
                        get: { model.previewEdited }, set: { model.playVariant(edited: $0) }
                    )) {
                        Text("Original").tag(false)
                        Text("Edited").tag(true)
                    }
                    .labelsHidden()
                    .pickerStyle(.segmented)
                    if model.previewEdited, edit.cutCount == 0 {
                        Text("No automatic cuts")
                            .font(.system(size: 12))
                            .foregroundStyle(muted)
                    }
                }
                if take.mode == .video {
                    RecordedVideoView(player: player)
                        .background(ink)
                        .frame(minHeight: 125, maxHeight: .infinity)
                } else {
                    AudioReview(player: player, durationMs: model.previewEdited
                        ? model.edits[take.id]?.durationMs ?? take.durationMs : take.durationMs)
                        .id(player)
                        .frame(height: 124)
                }
            } else if capture.previewing {
                HStack {
                    sectionTitle("Camera")
                    Spacer()
                    ToolbarButton(title: "Enlarge Preview", symbol: "arrow.up.left.and.arrow.down.right") {
                        model.showLargePreview = true
                    }
                }
                livePreview
                    .frame(minHeight: 125, maxHeight: .infinity)
            } else {
                compactCameraControls
                Divider().overlay(grid)
            }

            VStack(alignment: .leading, spacing: 9) {
                sectionTitle("Takes")
                if model.takes.isEmpty {
                    Text("Play and select saved takes here.")
                        .font(.system(size: 12))
                        .foregroundStyle(muted)
                        .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                } else {
                    ScrollView {
                        VStack(spacing: 0) {
                            ForEach(Array(model.takes.enumerated().reversed()), id: \.element.id) { index, take in
                                takeRow(take, number: index + 1)
                            }
                        }
                    }
                    .frame(maxHeight: showsVideoPreview ? 128 : .infinity)
                }
            }
        }
        .padding(.horizontal, 22)
        .padding(.vertical, 22)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var compactCameraControls: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                sectionTitle("Camera")
                Text(model.previewBusy ? "Starting camera…" : "Off · Audio only")
                    .font(.system(size: 12))
                    .foregroundStyle(muted)
            }
            Spacer(minLength: 0)
            if model.previewBusy {
                ProgressView()
                    .controlSize(.small)
                    .accessibilityHidden(true)
            } else if !model.busy {
                ToolbarButton(title: "Turn On Camera", symbol: "video") {
                    Task { await model.togglePreview() }
                }
                .fixedSize(horizontal: true, vertical: false)
            }
        }
        .frame(minHeight: 35)
    }

    private var livePreview: some View {
        ZStack(alignment: .bottomTrailing) {
            ink
            PreviewLayer(session: capture.session).accessibilityLabel("Live camera preview")
            if !model.busy {
                Button {
                    Task { await model.togglePreview() }
                } label: {
                    actionLabel("Turn Off Camera", "video.slash")
                }
                .buttonStyle(FilledButton(background: Color(red: 0.23, green: 0.23, blue: 0.21)))
                .padding(13)
            }
        }
    }

    private func takeRow(_ take: RecordingTake, number: Int) -> some View {
        HStack(spacing: 9) {
            Button {
                model.select(take)
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: model.selected?.id == take.id ? "largecircle.fill.circle" : "circle")
                        .font(.system(size: 12))
                        .foregroundStyle(model.selected?.id == take.id ? signal : muted)
                    Text("Take \(number)")
                        .font(.system(size: 13, weight: .medium))
                    Text(model.editingTakeIDs.contains(take.id) ? "Editing…" : take.mode == .video ? "Video" : "Audio")
                        .font(.system(size: 12))
                        .foregroundStyle(muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(model.selected?.id == take.id ? .isSelected : [])
            Text(displayDuration(take.durationMs))
                .font(.system(size: 12).monospacedDigit())
                .foregroundStyle(muted)
            Button {
                model.select(take, listen: true)
            } label: {
                Image(systemName: "play.fill")
                    .font(.system(size: 10, weight: .semibold))
                    .frame(width: 30, height: 30)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Play Take \(number)")
        }
        .frame(minHeight: 35)
        .overlay(alignment: .bottom) {
            Rectangle().fill(grid).frame(height: 1)
        }
        .disabled(model.busy)
    }

    private var footer: some View {
        HStack(spacing: 14) {
            ToolbarButton(
                title: model.store != nil ? "Recording Folder" : "Save Location",
                symbol: "folder"
            ) {
                if model.store == nil { model.chooseFolder() } else { model.revealSession() }
            }
            .disabled(model.busy)
            .help(model.sessionFolder?.path ?? "Choose a save folder")

            Spacer(minLength: 10)

            HStack(spacing: 8) {
                Circle().fill(model.phase == .recording ? signal : grid).frame(width: 7, height: 7)
                Text(model.statusLabel).font(.system(size: 12, weight: .medium))
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text(model.elapsedTime(at: context.date))
                        .font(.system(size: 18, weight: .medium).monospacedDigit())
                }
            }
            .foregroundStyle(muted)

            if model.phase == .recording || model.phase == .paused {
                ToolbarButton(title: model.phase == .paused ? "Resume" : "Pause",
                              symbol: model.phase == .paused ? "play" : "pause") { model.togglePause() }
                Button { model.stop() } label: { actionLabel("Stop & Save", "stop.fill") }
                    .buttonStyle(FilledButton(background: signal))
            } else {
                if model.selected != nil {
                    ToolbarButton(title: model.manifest == nil ? "Send to Agent" : "Show Handoff",
                                  symbol: model.manifest == nil ? "arrow.up.right" : "doc.text") {
                        if model.manifest == nil { model.submit() } else { model.revealSession() }
                    }
                    .disabled(model.busy || (model.manifest == nil && model.selectedIsEditing))
                }
                Button {
                    Task { await model.start() }
                } label: {
                    actionLabel(startTitle, "circle.fill")
                }
                .buttonStyle(FilledButton(background: signal))
                .disabled(!model.canStart)
                .keyboardShortcut("r", modifiers: [.command])
            }
        }
        .padding(.horizontal, 28)
        .padding(.vertical, 16)
    }

    private var startTitle: String {
        if capture.previewing { return model.takes.isEmpty ? "Record Video" : "Record Video Again" }
        return model.takes.isEmpty ? "Record Audio" : "Record Audio Again"
    }
}

private struct CameraPreviewSheet: View {
    @ObservedObject var capture: MediaCapture
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Camera Preview").font(.system(size: 25, weight: .semibold))
                Spacer()
                ToolbarButton(title: "Done", symbol: "xmark") { dismiss() }
                    .keyboardShortcut(.cancelAction)
            }
            PreviewLayer(session: capture.session)
                .aspectRatio(16.0 / 9.0, contentMode: .fit)
                .accessibilityLabel("Live camera preview")
        }
        .padding(22)
        .frame(idealWidth: 790)
        .background(paper)
    }
}

struct AudioReview: View {
    let player: AVPlayer
    let durationMs: Int
    @State private var playing = true

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "waveform").font(.system(size: 27, weight: .light))
            Text(displayDuration(durationMs)).font(.system(size: 18).monospacedDigit())
            HStack(spacing: 8) {
                ToolbarButton(title: playing ? "Pause" : "Play", symbol: playing ? "pause.fill" : "play.fill") {
                    playing.toggle()
                    if playing { player.play() } else { player.pause() }
                }
                ToolbarButton(title: "Replay", symbol: "arrow.counterclockwise") {
                    player.seek(to: .zero)
                    player.play()
                    playing = true
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime, object: player.currentItem)) { _ in
            playing = false
            player.seek(to: .zero)
        }
        .background(Color.white.opacity(0.43))
        .overlay(Rectangle().strokeBorder(grid, lineWidth: 1))
    }
}

struct RecordedVideoView: NSViewRepresentable {
    let player: AVPlayer

    func makeNSView(context: Context) -> AVPlayerView {
        let view = AVPlayerView()
        view.controlsStyle = .inline
        view.videoGravity = .resizeAspect
        view.player = player
        return view
    }

    func updateNSView(_ view: AVPlayerView, context: Context) {
        if view.player !== player { view.player = player }
    }
}

private struct PreviewLayer: NSViewRepresentable {
    let session: AVCaptureSession

    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        view.wantsLayer = true
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspect
        layer.backgroundColor = NSColor.black.cgColor
        view.layer = layer
        return view
    }

    func updateNSView(_ view: NSView, context: Context) {
        if let layer = view.layer as? AVCaptureVideoPreviewLayer, layer.session !== session {
            layer.session = session
        }
    }
}

private func sectionTitle(_ text: String) -> some View {
    Text(text).font(.system(size: 13, weight: .semibold)).accessibilityAddTraits(.isHeader)
}

func displayDuration(_ ms: Int) -> String {
    let seconds = ms / 1_000
    return String(format: "%02d:%02d", seconds / 60, seconds % 60)
}

private func actionLabel(_ title: String, _ symbol: String) -> some View {
    Label(title, systemImage: symbol)
        .font(.system(size: 13, weight: .semibold))
        .lineLimit(1)
}

struct ToolbarButton: View {
    let title: String
    let symbol: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            actionLabel(title, symbol)
                .foregroundStyle(ink)
                .padding(.horizontal, 11)
                .frame(minHeight: 35)
                .overlay(Rectangle().strokeBorder(grid, lineWidth: 1))
                .contentShape(Rectangle())
        }
        .buttonStyle(PlainFeedback())
    }
}

private struct FilledButton: ButtonStyle {
    let background: Color
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(Color.white)
            .padding(.horizontal, 15)
            .frame(minHeight: 38)
            .background(background.opacity(enabled ? (configuration.isPressed ? 0.77 : 1) : 0.42))
            .contentShape(Rectangle())
    }
}

private struct PlainFeedback: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(.black.opacity(configuration.isPressed ? 0.08 : 0))
            .opacity(enabled ? 1 : 0.40)
    }
}
