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

    struct RetakeNotice: Equatable {
        let count: Int
        let line: String
        let confirmed: Bool
    }

    private struct ActiveTake {
        let id: String
        let store: SessionStore
        let mode: RecordingMode
        let script: String
        let temporary: URL
        let final: URL
        var locale: Locale {
            store.request.locale.map { Locale(identifier: $0) }
                ?? Locale(identifier: script.range(of: #"\p{Han}"#, options: .regularExpression) == nil ? "en-US" : "zh-CN")
        }
        let journal: SegmentJournal
    }

    let capture = MediaCapture()
    @Published var draft = ""
    @Published private(set) var phase: Phase = .idle
    @Published private(set) var workspace: URL?
    @Published private(set) var store: SessionStore?
    @Published private(set) var takes: [RecordingTake] = []
    @Published private(set) var selected: RecordingTake?
    @Published private(set) var previewTake: RecordingTake?
    @Published private(set) var edits: [String: EditedTake] = [:]
    @Published private(set) var editingTakeIDs: Set<String> = []
    @Published private(set) var previewEdited = false
    @Published private(set) var player: AVPlayer?
    @Published private(set) var manifest: URL?
    @Published private(set) var alertText: String?
    @Published private(set) var previewBusy = false
    @Published var showLargePreview = false
    @Published var showLibrary = false
    @Published private(set) var promptProgress: PromptProgress?
    @Published private(set) var retakeNotice: RetakeNotice?
    private var confirmedRetakeNotice: RetakeNotice?
    @Published private(set) var promptState: PromptState = .preparing
    @Published private(set) var libraryWorkspaces: [URL] =
        (UserDefaults.standard.stringArray(forKey: "recordingLibraryWorkspaces") ?? [])
        .map { URL(fileURLWithPath: $0, isDirectory: true) }

    private var activeTake: ActiveTake?
    private var promptTask: Task<Void, Never>?
    private var endingReviewTask: Task<Void, Never>?
    private var promptAudioHistory: PromptAudioHistory?
    private var pendingEndingReviews: [PromptProgress.EndingReview] = []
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

    var selectedIsEditing: Bool {
        selected.map { editingTakeIDs.contains($0.id) } ?? false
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
            retakeNotice = nil
            confirmedRetakeNotice = nil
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
        retakeNotice = nil
        confirmedRetakeNotice = nil
        edits = [:]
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
            let progress = PromptProgress(script: draft)
            let journal = SegmentJournal(directory: final.deletingLastPathComponent(), cues: progress.cues)
            let recording = ActiveTake(
                id: id, store: current, mode: mode, script: draft, temporary: temporary, final: final, journal: journal
            )
            activeTake = recording
            retakeNotice = nil
            confirmedRetakeNotice = nil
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
            if let latestPrompt {
                presentRetake(latestPrompt, isFinal: latestPrompt.retakeCount == confirmedPrompt?.retakeCount)
                showPrompt(latestPrompt)
            }
            persistPhase(.recording)
        default: break
        }
    }

    func stop() {
        guard phase == .recording || phase == .paused else { return }
        accumulate()
        phase = .saving
        if promptState != .ready { promptTask?.cancel() }
        capture.stop()
    }

    func select(_ take: RecordingTake, listen: Bool = false) {
        guard !busy, let store else { return }
        do {
            try store.selectTake(id: take.id)
            try refresh()
            phase = manifest != nil ? .submitted : .review
            if !listen { dismissPlayback(); return }
            previewTake = take
            playVariant(edited: edits[take.id] != nil)
        } catch { report(error) }
    }

    func deleteTake(_ take: RecordingTake) {
        guard !busy, !editingTakeIDs.contains(take.id), let store else { return }
        do {
            try store.deleteTake(id: take.id)
            if previewTake?.id == take.id { dismissPlayback() }
            try refresh()
            elapsed = Double(selected?.durationMs ?? 0) / 1000
            phase = manifest != nil ? .submitted : takes.isEmpty ? .idle : .review
            alertText = nil
        } catch { report(error) }
    }

    func playVariant(edited: Bool) {
        guard let store, let take = previewTake else { return }
        let edit = edited ? edits[take.id] : nil
        let url = store.directory.appendingPathComponent(edit?.media ?? take.media)
        player?.pause()
        previewEdited = edit != nil
        let next = AVPlayer(url: url)
        player = next
        next.play()
    }

    func dismissPlayback() {
        player?.pause()
        player = nil
        previewTake = nil
        previewEdited = false
    }

    func submit() {
        guard !busy, !selectedIsEditing, let store, let selected else { return }
        do {
            manifest = try store.submit(useEdited: edits[selected.id] != nil)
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
        edits = Dictionary(uniqueKeysWithValues: takes.compactMap { take in
            (try? store.editedTake(id: take.id)).map { (take.id, $0) }
        })
        selected = takes.first { $0.id == state.selectedTakeId }
        manifest = state.manifestPath.map { store.directory.appendingPathComponent($0) }
    }

    private func accumulate() {
        if let startedAt { elapsed += max(0, Date().timeIntervalSince(startedAt)) }
        startedAt = nil
    }

    private func finish(_ result: Result<CapturedMedia, Error>) {
        guard let take = activeTake else { return }
        accumulate()
        phase = .saving
        do {
            let media = try result.get()
            try FileManager.default.moveItem(at: take.temporary, to: take.final)
            try take.store.completeTake(id: take.id, mode: take.mode, durationMs: media.durationMs, script: take.script)
            try refresh()
            elapsed = Double(media.durationMs) / 1000
            editingTakeIDs.insert(take.id)
            if let speech = promptTask {
                // Capture has closed the stream. Give Speech a bounded window to flush the last paragraph.
                let timeout = Task {
                    try await Task.sleep(for: .seconds(3))
                    self.finalizeCapture(take, media: media)
                }
                Task {
                    await speech.value
                    timeout.cancel()
                    self.finalizeCapture(take, media: media)
                }
            } else {
                finalizeCapture(take, media: media)
            }
        } catch {
            activeTake = nil
            endPrompt()
            try? take.store.setPhase(.failed, failure: error.localizedDescription)
            try? refresh()
            phase = takes.isEmpty ? .idle : .review
            report(error)
        }
    }

    private func finalizeCapture(_ take: ActiveTake, media: CapturedMedia) {
        guard activeTake?.id == take.id else { return }
        activeTake = nil
        endPrompt()
        retakeNotice = confirmedRetakeNotice
        phase = .review
        prepareEdit(for: take, media: media)
    }

    private func prepareEdit(for take: ActiveTake, media: CapturedMedia) {
        let work = Task.detached(priority: .utility) {
            let live = try await take.journal.finish(durationMs: media.durationMs, sourceTiming: media.hasSourceTiming)
            var timeline = live
            var analysis = EditAnalysis.live
            if !live.timingVerified, let source = try? await Self.reanalyzeSource(for: take, durationMs: media.durationMs),
               source.timingVerified, source.segments.contains(where: { $0.boundary != nil }) {
                timeline = source
                analysis = .source
            }
            let directory = take.final.deletingLastPathComponent()
            let boundaries = try? await SourceAudioActivity.boundaries(at: take.final, durationMs: media.durationMs)
            timeline = timeline.verifyingSplices(with: boundaries)
            if let boundaries {
                if analysis == .live, timeline.needsParagraphReview,
                   let source = try? await Self.reanalyzeSource(for: take, durationMs: media.durationMs, reviewingFile: true) {
                    let recovered = timeline.incorporatingVerifiedParagraphs(from: source.verifyingSplices(with: boundaries))
                    if recovered.appliedCutCount > timeline.appliedCutCount {
                        timeline = recovered
                        analysis = .source
                    }
                }
                if take.locale.language.languageCode?.identifier == "zh",
                   let recovered = try? await MandarinRetakeReview.apply(
                       to: timeline, original: take.final, script: take.script, locale: take.locale,
                       boundaries: boundaries, sidecarsAt: directory
                   ), recovered.appliedCutCount > timeline.appliedCutCount {
                    timeline = recovered
                    analysis = .source
                }
                let transcript = directory.appendingPathComponent(analysis.transcriptName)
                // Only source-clock transcripts can corroborate that brief
                // sounds at the edges are outside the spoken material.
                let timedSpeech = timeline.timingVerified ? (try? SegmentJournal.speechSpans(at: transcript)) ?? [] : []
                timeline = timeline.shorteningPauses(with: boundaries, speech: timedSpeech)
            }
            let path = directory.appendingPathComponent(analysis.timelineName)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try encoder.encode(timeline).write(to: path, options: .atomic)
            let output = take.final.deletingLastPathComponent()
                .appendingPathComponent("edited-\(UUID().uuidString.lowercased())")
                .appendingPathExtension(take.final.pathExtension)
            do {
                let duration = try await EditedMedia.export(
                    original: take.final, output: output, mode: take.mode, timeline: timeline
                )
                try take.store.publishEditedTake(
                    id: take.id, file: output, durationMs: duration, cutCount: timeline.appliedCutCount, analysis: analysis
                )
            } catch {
                try? FileManager.default.removeItem(at: output)
                throw error
            }
        }
        Task {
            defer { editingTakeIDs.remove(take.id) }
            do {
                try await work.value
                if store?.directory == take.store.directory, let edit = try take.store.editedTake(id: take.id) {
                    edits[take.id] = edit
                }
            } catch {
                if store?.directory == take.store.directory {
                    alertText = "Could not prepare the edited version. The original is available. \(error.localizedDescription)"
                }
            }
        }
    }

    private static func reanalyzeSource(
        for take: ActiveTake, durationMs: Int, reviewingFile: Bool = false
    ) async throws -> SegmentTimeline {
        var progress = PromptProgress(script: take.script)
        let journal = SegmentJournal(directory: take.final.deletingLastPathComponent(), cues: progress.cues, analysis: .source)
        let audio = try await PromptSpeech.sourceAudio(at: take.final)
        try await PromptSpeech.run(locale: take.locale, audio: audio, reviewingFile: reviewingFile) { update in
            guard case let .transcript(text, true, timing) = update else { return }
            progress.receive(text, isFinal: true, timing: timing)
            journal.append(text: text, timing: timing, events: progress.events)
        }
        return try await journal.finish(durationMs: durationMs, sourceTiming: true)
    }

    private func startPrompt(audio: AsyncStream<AnalyzerInput>?, for take: ActiveTake) {
        guard confirmedPrompt != nil, let audio else {
            promptState = .unavailable
            return
        }
        let locale = take.locale
        let id = take.id
        let history = PromptAudioHistory()
        promptAudioHistory = history
        promptTask = Task.detached(priority: .userInitiated) { [weak self] in
            do {
                try await PromptSpeech.run(locale: locale, audio: audio.map { await history.retain($0) }) { [weak self] update in
                    self?.receivePrompt(update, takeID: id)
                }
            } catch {
                guard !Task.isCancelled else { return }
                await self?.promptUnavailable(takeID: id)
            }
        }
    }

    private func receivePrompt(_ update: PromptSpeech.Update, takeID: String) {
        guard let take = activeTake, take.id == takeID,
              phase == .recording || phase == .paused || phase == .saving else { return }
        switch update {
        case .ready: promptState = .ready
        case let .transcript(text, isFinal, timing):
            guard var progress = confirmedPrompt else { return }
            progress.receive(text, isFinal: isFinal, timing: timing)
            if isFinal {
                confirmedPrompt = progress
                take.journal.append(text: text, timing: timing, events: progress.events)
            }
            latestPrompt = progress
            if isFinal, phase == .recording || phase == .paused {
                scheduleEndingReviews(progress.endingReviews, for: take)
            }
            if phase == .recording || phase == .saving {
                presentRetake(progress, isFinal: isFinal)
                showPrompt(progress)
            }
        }
    }

    private func scheduleEndingReviews(_ reviews: [PromptProgress.EndingReview], for take: ActiveTake) {
        guard !reviews.isEmpty, let history = promptAudioHistory else { return }
        pendingEndingReviews.append(contentsOf: reviews)
        pendingEndingReviews = Array(pendingEndingReviews.suffix(4))
        guard endingReviewTask == nil else { return }
        endingReviewTask = Task { [weak self] in
            while let self, self.activeTake?.id == take.id, !Task.isCancelled,
                  !self.pendingEndingReviews.isEmpty {
                let review = self.pendingEndingReviews.removeFirst()
                guard let audio = await history.audio(for: review.audio),
                      let transcript = try? await PromptSpeech.reviewEnding(locale: take.locale, audio: audio),
                      self.activeTake?.id == take.id, !Task.isCancelled,
                      self.confirmedPrompt?.confirmEnding(review, with: transcript) == true
                else { continue }
                if self.latestPrompt?.confirmEnding(review, with: transcript) == true,
                   self.phase == .recording, let progress = self.latestPrompt {
                    self.showPrompt(progress)
                }
            }
            if self?.activeTake?.id == take.id { self?.endingReviewTask = nil }
        }
    }

    private func presentRetake(_ progress: PromptProgress, isFinal: Bool) {
        let priorCount = confirmedRetakeNotice?.count ?? 0
        if let cue = progress.firstRetakeCueInUpdate, progress.cues.indices.contains(cue),
           progress.retakeCount > priorCount {
            let notice = RetakeNotice(count: progress.retakeCount, line: progress.cues[cue].text, confirmed: isFinal)
            if isFinal { confirmedRetakeNotice = notice }
            if retakeNotice != notice { retakeNotice = notice }
        } else if let cue = progress.possibleRetakeCue, progress.cues.indices.contains(cue) {
            let notice = RetakeNotice(count: priorCount + 1, line: progress.cues[cue].text, confirmed: false)
            if retakeNotice != notice { retakeNotice = notice }
        } else if retakeNotice != confirmedRetakeNotice {
            retakeNotice = confirmedRetakeNotice
        }
    }

    private func showPrompt(_ progress: PromptProgress) {
        if promptProgress?.current != progress.current ||
            promptProgress?.states != progress.states ||
            promptProgress?.read != progress.read ||
            promptProgress?.retakeCount != progress.retakeCount ||
            promptProgress?.retakeCue != progress.retakeCue ||
            promptProgress?.firstRetakeCueInUpdate != progress.firstRetakeCueInUpdate {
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
        endingReviewTask?.cancel()
        endingReviewTask = nil
        pendingEndingReviews.removeAll()
        promptAudioHistory = nil
        confirmedPrompt = nil
        latestPrompt = nil
        promptProgress = nil
    }
}
