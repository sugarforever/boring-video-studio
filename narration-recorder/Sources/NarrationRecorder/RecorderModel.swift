import AppKit
import AVKit
import RecorderCore
import Speech
import SwiftUI
import UniformTypeIdentifiers

@MainActor
final class RecorderModel: ObservableObject {
    enum Phase {
        case idle, preparing, recording, paused, saving, review, submitted
    }

    enum PromptState {
        case preparing, ready, unavailable
    }

    private struct ActiveTake {
        let id: String
        let store: SessionStore
        let mode: RecordingMode
        let script: String
        let temporary: URL
        let final: URL
    }

    let capture = MediaCapture()
    @Published var draft = ""
    @Published private(set) var phase: Phase = .idle
    @Published private(set) var workspace: URL?
    @Published private(set) var store: SessionStore?
    @Published private(set) var takes: [RecordingTake] = []
    @Published private(set) var selected: RecordingTake?
    @Published private(set) var previewTake: RecordingTake?
    @Published private(set) var player: AVPlayer?
    @Published private(set) var manifest: URL?
    @Published private(set) var alertText: String?
    @Published private(set) var previewBusy = false
    @Published var showLargePreview = false
    @Published var showLibrary = false
    @Published private(set) var promptProgress: PromptProgress?
    @Published private(set) var promptState: PromptState = .preparing
    @Published private(set) var libraryWorkspaces: [URL] =
        (UserDefaults.standard.stringArray(forKey: "recordingLibraryWorkspaces") ?? [])
        .map { URL(fileURLWithPath: $0, isDirectory: true) }

    private var activeTake: ActiveTake?
    private var promptTask: Task<Void, Never>?
    private var confirmedPrompt: PromptProgress?
    private var latestPrompt: PromptProgress?
    private var stopWhenStarted = false
    @Published private var startedAt: Date?
    @Published private var elapsed: TimeInterval = 0

    init() {
        capture.onFinish = { [weak self] in self?.finish($0) }
    }

    var busy: Bool {
        [.preparing, .recording, .paused, .saving].contains(phase)
    }

    var canStart: Bool {
        !busy && !previewBusy && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var title: String {
        store?.request.title ?? "Narration Recorder"
    }

    var sessionFolder: URL? { store?.directory ?? workspace }

    var statusLabel: String {
        switch phase {
        case .idle: "Ready"
        case .preparing: "Preparing…"
        case .recording: "Recording"
        case .paused: "Paused"
        case .saving: "Saving…"
        case .review: "Ready to review"
        case .submitted: "Delivered"
        }
    }

    func elapsedTime(at date: Date) -> String {
        let seconds = Int(elapsed + (startedAt.map { max(0, date.timeIntervalSince($0)) } ?? 0))
        return String(format: "%02d:%02d", seconds / 60, seconds % 60)
    }

    func chooseFolder() {
        guard store == nil, !busy else { return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "Use This Folder"
        if panel.runModal() == .OK { workspace = panel.url }
    }

    func browseProjects() {
        guard !busy, !previewBusy else { return }
        dismissPlayback()
        showLibrary = true
    }

    func addLibraryFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.message = "Choose the folder where you saved your recordings."
        panel.prompt = "Add"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        let parent = url.deletingLastPathComponent()
        let folder = url.lastPathComponent == "recordings" && parent.lastPathComponent == "narration"
            ? parent.deletingLastPathComponent() : url
        rememberLibraryWorkspace(folder)
    }

    private func rememberLibraryWorkspace(_ folder: URL) {
        let url = folder.standardizedFileURL.resolvingSymlinksInPath()
        guard !libraryWorkspaces.contains(where: { $0.path == url.path }) else { return }
        libraryWorkspaces.append(url)
        UserDefaults.standard.set(libraryWorkspaces.map(\.path), forKey: "recordingLibraryWorkspaces")
    }

    func importScript() {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.plainText, .text] +
            ["md", "srt", "vtt"].compactMap { UTType(filenameExtension: $0) }
        panel.prompt = "Import Script"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            draft = try RecordingRequest.readText(from: url)
            alertText = nil
        } catch { report(error) }
    }

    func openRequest(_ url: URL) {
        do {
            let opened = try SessionStore(requestURL: url)
            if store?.id == opened.id, store?.directory == opened.directory { return }
            if busy || previewBusy {
                try opened.setPhase(.busy)
                return
            }
            let unsavedDraft = store == nil && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            if (store != nil && manifest == nil) || unsavedDraft {
                try opened.setPhase(.busy, failure: "The current recording has not been delivered.")
                alertText = "A new recording request is waiting. Deliver the current recording or choose New, then retry the request."
                return
            }
            capture.stopPreview()
            dismissPlayback()
            store = opened
            workspace = nil
            draft = opened.request.text
            alertText = nil
            let current = try opened.state()
            if [.opening, .busy].contains(current.phase) {
                try opened.setPhase(current.takes.isEmpty ? .readyToRecord : .review)
            } else if [.recording, .paused].contains(current.phase) {
                let reason = "The last recording ended unexpectedly. You can still play saved takes."
                try opened.setPhase(.failed, failure: reason)
                alertText = reason
            }
            try refresh()
            rememberLibraryWorkspace(opened.workspace)
            phase = manifest != nil ? .submitted : takes.isEmpty ? .idle : .review
        } catch { report(error) }
    }

    func newDraft() {
        guard !busy, !previewBusy else { return }
        if (store != nil || !draft.isEmpty) && manifest == nil {
            let confirm = NSAlert()
            confirm.messageText = "Start a new recording project?"
            confirm.informativeText = store == nil ? "This will clear the script in this window." : "This will end the current request. Your saved takes will stay in their original folder."
            confirm.addButton(withTitle: "New")
            confirm.addButton(withTitle: "Cancel")
            guard confirm.runModal() == .alertFirstButtonReturn else { return }
            if let store {
                do { try store.setPhase(.cancelled, failure: "The user started a new recording project.") }
                catch { report(error); return }
            }
        }
        capture.stopPreview()
        dismissPlayback()
        store = nil
        workspace = nil
        draft = ""
        takes = []
        selected = nil
        manifest = nil
        phase = .idle
        elapsed = 0
        alertText = nil
    }

    func showCamera() async {
        guard !busy, !previewBusy else { return }
        dismissPlayback()
        previewBusy = true
        defer { previewBusy = false }
        do {
            try await capture.preparePreview()
            alertText = nil
        } catch { report(error) }
    }

    func togglePreview() async {
        if capture.previewing {
            guard !busy, !previewBusy else { return }
            capture.stopPreview()
        } else {
            await showCamera()
        }
    }

    func start() async {
        guard canStart else { return }
        if store == nil && workspace == nil { chooseFolder() }
        guard canStart, store != nil || workspace != nil else { return }
        let mode: RecordingMode = capture.previewing ? .video : .audio
        alertText = nil
        dismissPlayback()
        phase = .preparing
        stopWhenStarted = false
        do {
            let current: SessionStore
            if let store {
                current = store
            } else if let workspace {
                let firstLine = draft.split(whereSeparator: \.isNewline).first.map(String.init) ?? "Narration Recorder"
                current = try SessionStore.prepare(request: RecordingRequest(
                    requestId: UUID().uuidString, title: String(firstLine.prefix(32)), mode: mode, text: draft
                ), workspace: workspace)
                store = current
                rememberLibraryWorkspace(current.workspace)
            } else { return }
            let id = UUID().uuidString.lowercased()
            let final = try current.makeTakeURL(id: id, mode: mode)
            let temporary = final.deletingLastPathComponent()
                .appendingPathComponent("capture-\(UUID().uuidString)").appendingPathExtension(final.pathExtension)
            let recording = ActiveTake(id: id, store: current, mode: mode, script: draft, temporary: temporary, final: final)
            activeTake = recording
            let progress = PromptProgress(script: recording.script)
            promptProgress = progress.cues.isEmpty ? nil : progress
            confirmedPrompt = promptProgress
            latestPrompt = nil
            promptState = .preparing
            let audio = try await capture.start(mode: mode, to: temporary)
            guard activeTake?.id == recording.id else { return }
            persistPhase(.recording)
            phase = .recording
            elapsed = 0
            startedAt = Date()
            if stopWhenStarted {
                stop()
            } else {
                startPrompt(audio: audio, for: recording)
            }
        } catch {
            endPrompt()
            if let activeTake {
                try? activeTake.store.setPhase(.failed, failure: error.localizedDescription)
            }
            activeTake = nil
            try? refresh()
            phase = takes.isEmpty ? .idle : .review
            report(error)
        }
    }

    func togglePause() {
        switch phase {
        case .recording:
            capture.pause()
            accumulate()
            phase = .paused
            persistPhase(.paused)
        case .paused:
            capture.resume()
            startedAt = Date()
            phase = .recording
            if let latestPrompt { showPrompt(latestPrompt) }
            persistPhase(.recording)
        default: break
        }
    }

    func stop() {
        guard phase == .recording || phase == .paused else { return }
        accumulate()
        phase = .saving
        promptTask?.cancel()
        capture.stop()
    }

    func select(_ take: RecordingTake, listen: Bool = false) {
        guard !busy, let store else { return }
        do {
            try store.selectTake(id: take.id)
            try refresh()
            phase = manifest != nil ? .submitted : .review
            if !listen { dismissPlayback(); return }
            let url = store.directory.appendingPathComponent(take.media)
            let player = AVPlayer(url: url)
            self.player?.pause()
            self.player = player
            previewTake = take
            player.play()
        } catch { report(error) }
    }

    func dismissPlayback() {
        player?.pause()
        player = nil
        previewTake = nil
    }

    func submit() {
        guard !busy, let store, selected != nil else { return }
        do {
            manifest = try store.submit()
            phase = .submitted
            alertText = nil
        } catch { report(error) }
    }

    func revealSession() {
        guard let sessionFolder else { return }
        if let manifest {
            NSWorkspace.shared.activateFileViewerSelecting([manifest])
        } else {
            NSWorkspace.shared.open(sessionFolder)
        }
    }

    func windowDidClose() {
        if phase == .recording || phase == .paused { stop() }
        if phase == .preparing { stopWhenStarted = true }
        capture.stopPreview()
        dismissPlayback()
    }

    func report(_ error: Error) {
        alertText = error.localizedDescription
    }

    private func persistPhase(_ state: SessionPhase) {
        do { try store?.setPhase(state) }
        catch { report(error) }
    }

    private func refresh() throws {
        guard let store else { return }
        let state = try store.state()
        takes = state.takes
        selected = takes.first { $0.id == state.selectedTakeId }
        manifest = state.manifestPath.map { store.directory.appendingPathComponent($0) }
    }

    private func accumulate() {
        if let startedAt { elapsed += max(0, Date().timeIntervalSince(startedAt)) }
        startedAt = nil
    }

    private func finish(_ result: Result<Int, Error>) {
        guard let activeTake else { return }
        self.activeTake = nil
        endPrompt()
        accumulate()
        do {
            let duration = try result.get()
            try FileManager.default.moveItem(at: activeTake.temporary, to: activeTake.final)
            try activeTake.store.completeTake(id: activeTake.id, mode: activeTake.mode, durationMs: duration, script: activeTake.script)
            try refresh()
            elapsed = Double(duration) / 1000
            phase = .review
        } catch {
            try? activeTake.store.setPhase(.failed, failure: error.localizedDescription)
            try? refresh()
            phase = takes.isEmpty ? .idle : .review
            report(error)
        }
    }

    private func startPrompt(audio: AsyncStream<AnalyzerInput>?, for take: ActiveTake) {
        guard confirmedPrompt != nil, let audio else {
            promptState = .unavailable
            return
        }
        let locale = take.store.request.locale.map { Locale(identifier: $0) }
            ?? Locale(identifier: take.script.range(of: #"\p{Han}"#, options: .regularExpression) == nil ? "en-US" : "zh-CN")
        let id = take.id
        promptTask = Task.detached(priority: .userInitiated) { [weak self] in
            do {
                try await PromptSpeech.run(locale: locale, audio: audio) { [weak self] update in
                    self?.receivePrompt(update, takeID: id)
                }
            } catch {
                guard !Task.isCancelled else { return }
                await self?.promptUnavailable(takeID: id)
            }
        }
    }

    private func receivePrompt(_ update: PromptSpeech.Update, takeID: String) {
        guard activeTake?.id == takeID, phase == .recording || phase == .paused else { return }
        switch update {
        case .ready: promptState = .ready
        case let .transcript(text, isFinal):
            guard var progress = confirmedPrompt else { return }
            progress.receive(text, isFinal: isFinal)
            if isFinal { confirmedPrompt = progress }
            latestPrompt = progress
            if phase == .recording { showPrompt(progress) }
        }
    }

    private func showPrompt(_ progress: PromptProgress) {
        if promptProgress?.current != progress.current ||
            promptProgress?.states != progress.states ||
            promptProgress?.unalignedSpeech != progress.unalignedSpeech ||
            promptProgress?.retakeCount != progress.retakeCount ||
            promptProgress?.retakeCue != progress.retakeCue {
            promptProgress = progress
        }
    }

    private func promptUnavailable(takeID: String) {
        guard activeTake?.id == takeID else { return }
        promptState = .unavailable
    }

    private func endPrompt() {
        promptTask?.cancel()
        promptTask = nil
        confirmedPrompt = nil
        latestPrompt = nil
        promptProgress = nil
    }
}
