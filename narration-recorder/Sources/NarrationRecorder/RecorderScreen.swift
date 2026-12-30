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
    @State private var showingRepair = false
    @State private var showingAgentGuide = false
    @AppStorage("readingSize") private var readingSize = 27.0
    @AppStorage("readingWidth") private var readingWidth = 920.0
    @AppStorage("nearLens") private var nearLens = true
    @AppStorage("textAbove") private var textAbove = false
    @AppStorage("previewHidden") private var previewHidden = false
    @AppStorage("previewAspect") private var previewAspect = 16.0 / 9
    @AppStorage("mirrorPreview") private var mirror = true
    private var live: Bool { capture.previewing && model.previewTake == nil }
    private var compact: Bool { live && nearLens && !model.editingScript && !model.draft.isEmpty }
    @State private var manualScroll = false
    @State private var hideTakes = false
    @State private var transientNotice: String?
    private struct SelectedParagraph: Identifiable { let id: Int }
    @State private var paragraph: SelectedParagraph?
    @State private var takeToDelete: RecordingTake?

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
                    if sidebarVisible {
                        Rectangle().fill(grid).frame(width: 1)
                        mediaPane
                            .frame(width: showsVideoPreview ? floor(area.size.width * 0.45) : 294)
                    }
                }
            }
            Divider().overlay(grid)
            let error = [capture.interruption, model.alertText].compactMap { $0 }.joined(separator: " ")
            if !error.isEmpty {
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
        .task(id: model.draft) {
            try? await Task.sleep(for: .milliseconds(350))
            if !Task.isCancelled { model.prewarmSpeech() }
        }
        .onChange(of: capture.previewing) { _, enabled in
            if !enabled { model.showLargePreview = false }
        }
        .onChange(of: model.takes.count) { old, new in
            if new > old { hideTakes = false }
        }
        .task(id: model.promptProgress?.retakeCount) {
            guard let progress = model.promptProgress, progress.retakeCount > 0 else {
                transientNotice = nil
                return
            }
            transientNotice = "Retake detected"
        }
        .onChange(of: model.promptProgress?.isRereadingEarlierParagraph) { previous, current in
            if previous == true && current == false, let paragraph = model.promptProgress?.readingParagraph {
                transientNotice = "Resumed · ¶\(paragraph)"
            }
        }
        .task(id: transientNotice) {
            guard transientNotice != nil else { return }
            try? await Task.sleep(for: .seconds(1.7))
            if !Task.isCancelled { transientNotice = nil }
        }
        .sheet(isPresented: $model.showLargePreview) { CameraPreviewSheet(capture: capture) }
        .sheet(isPresented: $model.showLibrary) { RecordingLibraryView(model: model) }
        .sheet(isPresented: $showingAgentGuide) { AgentConnectionGuide() }
        .alert("Move this take to the Trash?", isPresented: Binding(
            get: { takeToDelete != nil }, set: { if !$0 { takeToDelete = nil } }
        ), presenting: takeToDelete) { take in
            Button("Move to Trash", role: .destructive) { model.deleteTake(take) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("The original, edited version, and script for this take will move to the Trash.")
        }
    }

    private var header: some View {
        HStack(spacing: 16) {
            Text(model.title)
                .font(.system(size: 23, weight: .semibold))
                .tracking(-0.65)
                .lineLimit(1)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 10)
            if live { previewControls }
            if model.busy {
                Label(capture.previewing ? "Camera" : "Audio only", systemImage: capture.previewing ? "video" : "mic")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(muted)
            } else {
                HStack(spacing: 8) {
                    Menu {
                        Picker("Microphone", selection: $capture.microphones.selected) {
                            ForEach(capture.microphones.ids, id: \.self) { id in
                                Text(capture.deviceName(id, among: capture.microphones)).tag(id)
                            }
                        }
                    } label: { Image(systemName: "mic") }
                    .fixedSize()
                    .accessibilityLabel("Choose microphone")
                    .help(AVCaptureDevice(uniqueID: capture.microphones.selected)?.localizedName ?? "Choose microphone")
                    ToolbarButton(title: "Connect an Agent", symbol: "link", caption: "Agent") { showingAgentGuide = true }
                    ToolbarButton(title: "Projects", symbol: "archivebox") { model.browseProjects() }
                    ToolbarButton(title: "New Recording", symbol: "plus", iconOnly: true) { model.newDraft() }
                }
                .disabled(model.previewBusy)
            }
        }
        .frame(height: 34)
        .padding(.horizontal, 28)
        .padding(.vertical, 16)
    }

    private var previewControls: some View {
        HStack(spacing: 8) {
            VideoReadout(stats: capture.stats, fallback: capture.negotiated).help(capture.formatNote)
            Menu {
                Toggle("Near lens", isOn: $nearLens)
                Toggle("Text on top", isOn: $textAbove)
                Toggle("Mirror preview", isOn: $mirror)
                Picker("Preview ratio", selection: $previewAspect) {
                    Text("16:9").tag(16.0 / 9)
                    Text("1:1").tag(1.0)
                    Text("3:4").tag(0.75)
                }
            } label: { Image(systemName: "aspectratio") }
            .fixedSize().accessibilityLabel("Framing settings")
            ToolbarButton(title: previewHidden ? "Show Preview" : "Hide Preview",
                          symbol: previewHidden ? "eye.slash" : "eye", iconOnly: true) { previewHidden.toggle() }
            ToolbarButton(title: "Enlarge Preview and Configure Camera",
                          symbol: "arrow.up.left.and.arrow.down.right", iconOnly: true) {
                model.showLargePreview = true
            }
            if !model.busy {
                ToolbarButton(title: "Turn Off Camera", symbol: "video.slash", iconOnly: true) {
                    Task { await model.togglePreview() }
                }
            }
        }
    }

    private var scriptPane: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                sectionTitle("Script")
                if model.busy, let progress = model.promptProgress {
                    if progress.isRereadingEarlierParagraph, let paragraph = progress.readingParagraph {
                        Label("Retaking ¶\(paragraph)", systemImage: "arrow.uturn.backward")
                            .foregroundStyle(signal)
                        if let resume = progress.resumeParagraph {
                            Text("Resume at ¶\(resume)").foregroundStyle(muted)
                        }
                    } else if let transientNotice {
                        Label(transientNotice, systemImage: "arrow.turn.down.right").foregroundStyle(signal)
                    } else if let paragraph = progress.readingParagraph {
                        Text("¶\(paragraph) of \(progress.paragraphCount)").foregroundStyle(muted)
                    }
                }
                Spacer(minLength: 0)
                if model.busy, model.promptProgress != nil {
                    switch model.promptState {
                    case .preparing:
                        ProgressView().controlSize(.small)
                            .accessibilityLabel("Preparing speech recognition")
                    case .ready:
                        if manualScroll {
                            ToolbarButton(title: "Resume Follow-Along", symbol: "location.fill", caption: "Follow") {
                                manualScroll = false
                            }
                            .keyboardShortcut("l", modifiers: .command)
                        } else if let progress = model.promptProgress, !progress.cues.isEmpty {
                            ProgressView(value: Double(model.readingSnapshot?.read.count ?? 0), total: Double(progress.cues.count))
                                .progressViewStyle(.linear)
                                .frame(width: 76)
                                .accessibilityLabel("Script progress")
                                .accessibilityValue("\(model.readingSnapshot?.read.count ?? 0) of \(progress.cues.count) sentences reached")
                                .help("Script progress")
                        }
                    case .unavailable:
                        Label("Manual scroll", systemImage: "text.line.first.and.arrowtriangle.forward")
                            .font(.system(size: 12))
                            .foregroundStyle(muted)
                            .help("Speech recognition is unavailable. Scroll to keep reading.")
                    }
                } else if !model.busy {
                    if model.preparingSpeech {
                        ProgressView().controlSize(.mini)
                            .help("Preparing on-device follow-along. You can record now.")
                            .accessibilityLabel("Preparing follow-along")
                    }
                    if !sidebarVisible && !live {
                        if model.previewBusy {
                            ProgressView().controlSize(.small).accessibilityLabel("Starting camera")
                        } else {
                            ToolbarButton(title: "Turn On Camera", symbol: "video", iconOnly: true) {
                                Task { await model.togglePreview() }
                            }
                        }
                    }
                    if !model.takes.isEmpty && !showsVideoPreview && model.previewTake == nil {
                        ToolbarButton(title: hideTakes ? "Show Takes" : "Hide Takes", symbol: "sidebar.right", iconOnly: true) {
                            hideTakes.toggle()
                        }
                    }
                    if !model.draft.isEmpty {
                        ToolbarButton(title: model.editingScript ? "Finish Editing" : "Edit Script",
                                      symbol: model.editingScript ? "checkmark" : "pencil",
                                      caption: model.editingScript ? "Done" : "Edit") {
                            model.editingScript.toggle()
                        }
                    }
                    ToolbarButton(title: "Import Script", symbol: "arrow.down.doc", caption: "Import") {
                        model.importScript()
                    }
                }
                readingSettings
            }
            .font(.system(size: 13, weight: .medium))
            .lineLimit(1)
            .frame(height: 34)

            ZStack(alignment: .top) {
                if live && !previewHidden {
                    FloatingPreview(capture: capture, ratio: previewAspect)
                        .zIndex(textAbove ? -1 : 1)
                }
                manuscript
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .padding(.horizontal, 28)
        .padding(.vertical, 16)
    }

    private var manuscript: some View {
        ZStack(alignment: .topLeading) {
            if !model.busy && (model.editingScript || model.draft.isEmpty) {
                TextEditor(text: $model.draft)
                    .font(.system(size: readingSize))
                    .lineSpacing(10)
                    .scrollContentBackground(.hidden)
                    .padding(19)
                    .focused($scriptFocused)
                    .accessibilityLabel("Edit script")
                    .onAppear { scriptFocused = true }
                if model.draft.isEmpty {
                    Text("Paste or type your script")
                        .font(.system(size: 23))
                        .foregroundStyle(muted)
                        .padding(24)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            } else {
                let snapshot = model.readingSnapshot ?? ReadingSnapshot(model.readingDraft)
                let progress = snapshot.alignment
                if progress.cues.isEmpty {
                    ScrollView {
                        Text(model.draft)
                            .font(.system(size: readingSize))
                            .lineSpacing(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(24)
                            .textSelection(.enabled)
                    }
                } else {
                    PromptReadingView(
                        snapshot: snapshot, highlighting: model.busy && model.promptState != .unavailable,
                        fontSize: readingSize, manual: $manualScroll,
                        states: model.paragraphStates, review: model.paragraphTimeline
                    ) { index in
                        model.player?.pause()
                        paragraph = SelectedParagraph(id: index)
                    }
                    .sheet(item: $paragraph) { selection in
                        model.paragraphReview(selection.id)
                    }
                }
            }
        }
        .frame(maxWidth: readingWidth, maxHeight: compact ? 3 * (readingSize * 1.2 + 10) + 18 : .infinity, alignment: .topLeading)
        .background(live && textAbove && !previewHidden ? paper.opacity(0.78) : .clear)
        .background(scriptFocused ? .white.opacity(0.6) : .clear)
        .overlay(Rectangle().strokeBorder(scriptFocused ? ink : .clear).allowsHitTesting(false))
        .frame(maxWidth: .infinity)
    }

    private var sidebarVisible: Bool {
        showsVideoPreview || model.previewTake != nil || (!hideTakes && !model.takes.isEmpty)
    }

    private var readingSettings: some View {
        Menu {
            Picker("Text size", selection: $readingSize) {
                ForEach([23.0, 27.0, 32.0, 38.0, 46.0], id: \.self) { size in
                    Text("\(Int(size)) pt").tag(size)
                }
            }
            Picker("Line width", selection: $readingWidth) {
                Text("Narrow").tag(660.0)
                Text("Standard").tag(920.0)
                Text("Full").tag(10000.0)
            }
        } label: {
            Image(systemName: "textformat.size").frame(width: 28, height: 32)
        }
        .menuStyle(.borderlessButton)
        .tint(ink)
        .fixedSize()
        .accessibilityLabel("Reading settings")
        .help("Text size and line width")
    }

    private var showsVideoPreview: Bool {
        model.previewTake?.mode == .video
    }

    private var mediaPane: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let take = model.previewTake, let player = model.player {
                HStack {
                    sectionTitle("Playback")
                    Spacer()
                    if take.mode == .audio && !model.sendRepair, let store = model.store {
                        ToolbarButton(title: "Noise Reduction", symbol: "waveform.badge.minus", iconOnly: true) {
                            player.pause()
                            showingRepair = true
                        }
                        .disabled(model.selectedIsEditing)
                        .sheet(isPresented: $showingRepair) {
                            let edited = model.previewEdited
                            NoiseReductionView(store: store, take: take, edit: edited ? model.edits[take.id] : nil) { id in
                                try model.approveRepair(id, for: take.id, edited: edited)
                            }
                        }
                    }
                    ToolbarButton(title: "Back to Recording", symbol: "chevron.backward", iconOnly: true) { model.dismissPlayback() }
                }
                if model.edits[take.id] != nil || model.repairs[take.id] != nil {
                    Picker("Playback version", selection: Binding(
                        get: { model.sendRepair ? 2 : model.previewEdited ? 1 : 0 },
                        set: { value in
                            let edited = value == 2 ? model.repairs[take.id]?.edited == true : value == 1
                            model.playVariant(edited: edited, cleaned: value == 2)
                        }
                    )) {
                        Text("Original").tag(0)
                        if model.edits[take.id] != nil { Text("Edited").tag(1) }
                        if model.repairs[take.id] != nil { Text("Cleaned").tag(2) }
                    }
                    .labelsHidden()
                    .pickerStyle(.segmented)
                    if !model.sendRepair, model.previewEdited, model.edits[take.id]?.cutCount == 0 {
                        Text("No automatic cuts").font(.system(size: 12)).foregroundStyle(muted)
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
                        .frame(height: 139)
                }
                JoinReview(player: player, map: model.reviewMap, edited: model.previewEdited)
                    .id(take.id)
            } else if !capture.previewing {
                compactCameraControls
                Divider().overlay(grid)
            }

            VStack(alignment: .leading, spacing: 9) {
                sectionTitle("Takes")
                if model.takes.isEmpty {
                    Text("No takes yet")
                        .font(.system(size: 12))
                        .foregroundStyle(muted)
                        .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
                } else {
                    ScrollView {
                        VStack(spacing: 0) {
                            ForEach(Array(model.takes.enumerated().reversed()), id: \.element.id) { index, take in
                                takeRow(take, number: take.number ?? index + 1)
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
        HStack(spacing: 10) {
            Image(systemName: "mic")
                .font(.system(size: 15, weight: .medium))
                .frame(width: 28)
                .accessibilityHidden(true)
            Text("Audio only")
                .font(.system(size: 13, weight: .medium))
            Spacer(minLength: 0)
            if model.previewBusy {
                ProgressView()
                    .controlSize(.small)
                    .accessibilityLabel("Starting camera")
            } else if !model.busy {
                ToolbarButton(title: "Turn On Camera", symbol: "video", caption: "Camera") {
                    Task { await model.togglePreview() }
                }
            }
        }
        .frame(minHeight: 35)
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
                    if model.editingTakeIDs.contains(take.id) {
                        ProgressView().controlSize(.mini)
                            .accessibilityLabel("Editing")
                    } else {
                        Image(systemName: take.mode == .video ? "video" : "waveform")
                            .font(.system(size: 12))
                            .foregroundStyle(muted)
                            .accessibilityLabel(take.mode == .video ? "Video" : "Audio")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(model.selected?.id == take.id ? .isSelected : [])
            if model.failedEditIDs.contains(take.id) {
                Button { model.retryEdit(take) } label: { Image(systemName: "arrow.clockwise") }
                    .buttonStyle(.plain)
                    .help("Retry editing")
                    .accessibilityLabel("Retry editing")
            }
            Text(displayDuration(take.durationMs))
                .font(.system(size: 12).monospacedDigit())
                .foregroundStyle(muted)
            ToolbarButton(title: "Play Take \(number)", symbol: "play.fill", iconOnly: true) {
                model.select(take, listen: true)
            }
            ToolbarButton(title: "Delete Take \(number)", symbol: "trash", iconOnly: true) {
                takeToDelete = take
            }
            .padding(.leading, 5)
            .disabled(model.editingTakeIDs.contains(take.id))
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
                symbol: "folder", iconOnly: true
            ) {
                if model.store == nil { model.chooseFolder() } else { model.revealSession() }
            }
            .disabled(model.busy)
            .help(model.sessionFolder.map { "Recording folder: \($0.path)" } ?? "Choose a save folder")

            Spacer(minLength: 10)

            if model.phase == .recording {
                InputMeter(session: capture.session)
            }
            HStack(spacing: 8) {
                Image(systemName: statusSymbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(model.phase == .recording ? signal : muted)
                    .frame(width: 14)
                    .accessibilityHidden(true)
                Text(model.statusLabel).font(.system(size: 12, weight: .medium))
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text(model.elapsedTime(at: context.date))
                        .font(.system(size: 18, weight: .medium).monospacedDigit())
                }
            }
            .foregroundStyle(muted)

            if model.phase == .recording || model.phase == .paused {
                ToolbarButton(title: model.phase == .paused ? "Resume" : "Pause",
                              symbol: model.phase == .paused ? "play.fill" : "pause.fill",
                              iconOnly: true) { model.togglePause() }
                Button { model.stop() } label: { actionLabel("Stop", "stop.fill") }
                    .buttonStyle(FilledButton(background: signal))
                    .accessibilityLabel("Stop and save recording")
                    .help("Stop and save recording")
            } else {
                if model.selected != nil {
                    ToolbarButton(title: model.manifest == nil ? "Send to Agent" : "Show Handoff",
                                  symbol: model.manifest == nil ? "paperplane" : "doc.text",
                                  caption: model.manifest == nil ? (model.sendRepair ? "Send Cleaned" : model.sendEdited ? "Send Edited" : "Send Original") : "Handoff") {
                        if model.manifest == nil { model.submit() } else { model.revealSession() }
                    }
                    .disabled(model.busy || (model.manifest == nil && model.selectedIsEditing))
                }
                Button {
                    Task { await model.start() }
                } label: {
                    actionLabel("Record", "circle.fill")
                }
                .buttonStyle(FilledButton(background: signal))
                .accessibilityLabel(capture.previewing ? "Record video" : "Record audio")
                .help(capture.previewing ? "Record video (⌘R)" : "Record audio (⌘R)")
                .disabled(!model.canStart)
                .keyboardShortcut("r", modifiers: [.command])
            }
        }
        .padding(.horizontal, 28)
        .padding(.vertical, 16)
    }

    private var statusSymbol: String {
        switch model.phase {
        case .recording: "record.circle"
        case .paused: "pause.circle"
        case .preparing, .saving: "hourglass"
        case .review: "checkmark.circle"
        case .submitted: "paperplane.circle"
        case .idle: "circle"
        }
    }
}

private struct InputMeter: View {
    let session: AVCaptureSession
    @State private var quietSince: Date?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.1)) { frame in
            if let channel = session.outputs.compactMap({ $0.connection(with: .audio) }).first?.audioChannels.first {
                let power = AudioEnergy.meterPower(channel.averagePowerLevel)
                let quiet = power < -60
                let silent = quiet && quietSince.map { frame.date.timeIntervalSince($0) >= 4 } == true
                HStack(spacing: 3) {
                    if silent {
                        Label("Low input", systemImage: "mic.slash")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(muted)
                    } else {
                        ForEach(0..<10, id: \.self) { index in
                            Rectangle()
                                .fill(power > Float(index * 6 - 60) ? signal : grid)
                                .frame(width: 3, height: CGFloat(5 + index))
                        }
                    }
                }
                .onChange(of: quiet, initial: true) { _, value in
                    quietSince = value ? frame.date : nil
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(silent ? "Low microphone input" : "Microphone level")
                .accessibilityValue("\(Int(power)) decibels")
            }
        }
        .frame(width: 91)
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

struct PreviewLayer: NSViewRepresentable {
    let session: AVCaptureSession
    let fill: Bool

    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        view.wantsLayer = true
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = fill ? .resizeAspectFill : .resizeAspect
        if let connection = layer.connection, connection.isVideoRotationAngleSupported(0) {
            connection.videoRotationAngle = 0
        }
        if let connection = layer.connection, connection.isVideoMirroringSupported {
            connection.automaticallyAdjustsVideoMirroring = false
            connection.isVideoMirrored = false
        }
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
    var caption: String? = nil
    var iconOnly = false
    let action: () -> Void
    @FocusState private var focused: Bool
    @State private var hovering = false
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: symbol).frame(width: 15)
                if !iconOnly { Text(caption ?? title).lineLimit(1) }
            }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(ink)
            .padding(.horizontal, iconOnly ? 0 : 10)
            .frame(minWidth: 34, minHeight: 34)
            .background(hovering && enabled ? ink.opacity(0.06) : .clear)
            .overlay(Rectangle().strokeBorder(focused ? ink : .clear, lineWidth: 2))
            .contentShape(Rectangle())
        }
        .buttonStyle(PlainFeedback())
        .focused($focused)
        .onHover { hovering = $0 }
        .accessibilityLabel(title)
        .help(title)
    }
}

private struct FilledButton: ButtonStyle {
    let background: Color
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(Color.white)
            .padding(.horizontal, 15)
            .frame(minWidth: 103, minHeight: 38)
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
