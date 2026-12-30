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
        let history = PromptAudioHistory()
    }

    let capture = MediaCapture()
    @Published var draft = "" {
        didSet { cachedDraft = nil; paragraphTimeline = nil }
    }
    private var cachedDraft: PromptProgress?
    private var warmedLanguage: String?
    @Published private(set) var preparingSpeech = false
    private var warmup: Task<Void, Never>?
    private var lastEdit: Task<Void, Error>?

    var readingDraft: PromptProgress {
        if let cachedDraft { return cachedDraft }
        let progress = PromptProgress(script: draft)
        cachedDraft = progress
        return progress
    }

    func prewarmSpeech() {
        guard !draft.isEmpty, !busy else { return }
        let language = store?.request.locale ??
            (draft.range(of: #"\p{Han}"#, options: .regularExpression) == nil ? "en-US" : "zh-CN")
        guard language != warmedLanguage else { return }
        warmedLanguage = language
        warmup?.cancel()
        preparingSpeech = true
        warmup = Task(priority: .utility) { [weak self] in
            try? await PromptSpeech.prewarm(locale: Locale(identifier: language))
            if !Task.isCancelled { self?.preparingSpeech = false }
        }
    }
    @Published var editingScript = true
    @Published private var playbackChoices: [String: Bool] = [:]
    @Published private(set) var failedEditIDs: Set<String> = []
    private var finalization: (PendingEdit, EditLease)?
    private static let recoveryKey = "pendingEditRequests"

    @Published private(set) var repairs: [String: SessionStore.ApprovedRepair] = [:]
    @Published private var useRepair = Set<String>()
    var sendRepair: Bool { selected.map { useRepair.contains($0.id) && repairs[$0.id] != nil } ?? false }

    var sendEdited: Bool {
        guard let selected else { return false }
        return playbackChoices[selected.id] ?? (edits[selected.id] != nil)
    }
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
    @Published private(set) var paragraphTimeline: SegmentTimeline?
    func paragraphReview(_ index: Int) -> ParagraphReview? {
        guard let store, let take = previewTake, let edit = edits[take.id], previewEdited,
              let timeline = paragraphTimeline, let range = timeline.paragraphRange(index) else { return nil }
        return ParagraphReview(timeline: timeline, index: index, range: range,
                               edited: store.directory.appendingPathComponent(edit.media),
                               original: store.directory.appendingPathComponent(take.media),
                               analysis: edit.selectedAnalysis, mode: take.mode)
    }
    private(set) var reviewMap = ReviewMap([])
    @Published private(set) var manifest: URL?
    @Published private(set) var alertText: String?
    @Published private(set) var previewBusy = false
    @Published var showLargePreview = false
    @Published var showLibrary = false
    @Published private(set) var paragraphStates: [Int: ParagraphState] = [:]
    private var paragraphRevisions: [Int: Int] = [:]
    @Published private(set) var readingSnapshot: ReadingSnapshot?
    var promptProgress: PromptProgress? { readingSnapshot?.alignment }
    private var promptRevision = 0
    private var latestSnapshot: ReadingSnapshot?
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
    private var matcher: SpeechMatcher?
    private var confirmedRetakeCount = 0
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
            editingScript = draft.isEmpty
            alertText = nil
        } catch { report(error) }
    }

    func openPlayback(_ project: RecordedProject) throws {
        guard !busy, !previewBusy else { throw RecorderError.invalidTake("Finish the current recording first.") }
        let target = try SessionStore.open(workspace: project.workspace, id: project.id.lastPathComponent)
        if store?.directory != target.directory {
            guard store == nil ? draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty : manifest != nil else {
                throw RecorderError.invalidTake("Finish the current project or choose New before opening another one.")
            }
            let state = try target.state()
            guard [.review, .submitted, .failed].contains(state.phase) else {
                throw RecorderError.invalidTake("This project is still in use.")
            }
            openRequest(target.requestURL)
        }
        guard store?.directory == target.directory else { throw RecorderError.noSelection }
        try refresh()
        guard let selected else { throw RecorderError.noSelection }
        dismissPlayback()
        previewTake = selected
        playVariant(edited: sendEdited, cleaned: sendRepair)
    }

    func openRequest(_ url: URL) {
        do {
            let opened = try SessionStore(requestURL: url)
            if store?.id == opened.id, store?.directory == opened.directory {
                let current = try opened.state()
                if current.phase == .opening {
                    try opened.setPhase(current.takes.isEmpty ? .readyToRecord : .review)
                }
                return
            }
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
            editingScript = false
            playbackChoices = [:]
            useRepair.removeAll()
            repairs.removeAll()
            alertText = nil
            resumePendingEdits(in: opened)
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
        editingScript = true
        playbackChoices = [:]
        useRepair.removeAll()
        repairs.removeAll()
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
            if !draft.isEmpty { editingScript = false }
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
        editingScript = false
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
            if mode == .video {
                try capture.saveEffects(in: final.deletingLastPathComponent())
            }
            let progress = readingDraft
            let journal = SegmentJournal(directory: final.deletingLastPathComponent(), cues: progress.cues)
            let recording = ActiveTake(
                id: id, store: current, mode: mode, script: draft, temporary: temporary, final: final, journal: journal
            )
            activeTake = recording
            retakeNotice = nil
            confirmedRetakeNotice = nil
            promptRevision = 0
            latestSnapshot = progress.cues.isEmpty ? nil : ReadingSnapshot(progress)
            readingSnapshot = latestSnapshot
            matcher = SpeechMatcher(progress)
            confirmedRetakeCount = 0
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
            if let latestPrompt = latestSnapshot?.alignment {
                presentRetake(latestPrompt, isFinal: latestPrompt.retakeCount == confirmedRetakeCount)
                readingSnapshot = latestSnapshot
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
            dismissPlayback()
            previewTake = take
            playVariant(edited: sendEdited, cleaned: sendRepair)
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

    func approveRepair(_ id: UUID, for takeID: String, edited: Bool) throws {
        guard let store, previewTake?.id == takeID else { throw RecorderError.noSelection }
        repairs[takeID] = try store.approveRepair(takeID: takeID, id: id, edited: edited)
        manifest = nil
        phase = .review
        playVariant(edited: edited, cleaned: true)
    }

    func playVariant(edited: Bool, cleaned: Bool = false) {
        guard let store, let take = previewTake else { return }
        let edit = edited ? edits[take.id] : nil
        let repair = cleaned ? repairs[take.id] : nil
        if repair != nil { useRepair.insert(take.id) } else { useRepair.remove(take.id) }
        let media = repair.map { "takes/\(take.id)/\($0.folder)/narration.edited.wav" }
        let url = store.directory.appendingPathComponent(media ?? edit?.media ?? take.media)
        if let available = edits[take.id] {
            let folder = store.directory.appendingPathComponent(take.media).deletingLastPathComponent()
            let path = folder.appendingPathComponent(available.selectedAnalysis.timelineName)
            let timeline = try? JSONDecoder().decode(SegmentTimeline.self, from: Data(contentsOf: path))
            reviewMap = ReviewMap(timeline?.playbackIntervals ?? [])
            paragraphTimeline = !cleaned && edited && (try? String(contentsOf: folder.appendingPathComponent("script.txt"), encoding: .utf8)) == draft ? timeline : nil
        }
        let sameClock = previewEdited == (edit != nil)
        previewEdited = edit != nil
        playbackChoices[take.id] = previewEdited
        player = reviewPlayer(url: url, replacing: player, map: sameClock ? ReviewMap([]) : reviewMap, edited: previewEdited)
    }

    func dismissPlayback() {
        player?.pause()
        player = nil
        reviewMap = ReviewMap([])
        paragraphTimeline = nil
        previewTake = nil
        previewEdited = false
    }

    func submit() {
        guard !busy, !selectedIsEditing, let store, let selected else { return }
        do {
            manifest = try store.submit(useEdited: sendEdited, expectedTakeID: selected.id,
                                        repairID: sendRepair ? repairs[selected.id]?.id : nil)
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
        repairs = Dictionary(uniqueKeysWithValues: takes.compactMap { take in
            (try? store.latestRepair(takeID: take.id)).map { (take.id, $0) }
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
            rememberPendingRequest(take.store)
            let pending = try take.store.beginFinalization(
                id: take.id, capture: take.temporary, mode: take.mode, durationMs: media.durationMs,
                script: take.script, hasSourceTiming: media.hasSourceTiming
            )
            finalization = pending
            _ = try take.store.finalizeOriginal(pending.0)
            try refresh()
            elapsed = Double(media.durationMs) / 1000
            editingTakeIDs.insert(take.id)
            if let speech = promptTask {
                // Capture has closed the stream. Give Speech a bounded window to flush the last paragraph.
                let timeout = Task {
                    try await Task.sleep(for: .seconds(3))
                    self.finalizeCapture(take)
                }
                Task {
                    await speech.value
                    timeout.cancel()
                    self.finalizeCapture(take)
                }
            } else {
                finalizeCapture(take)
            }
        } catch {
            activeTake = nil
            finalization = nil
            endPrompt()
            try? take.store.setPhase(.failed, failure: error.localizedDescription)
            try? refresh()
            phase = takes.isEmpty ? .idle : .review
            report(error)
        }
    }

    private func finalizeCapture(_ take: ActiveTake) {
        guard activeTake?.id == take.id else { return }
        activeTake = nil
        endPrompt()
        retakeNotice = confirmedRetakeNotice
        phase = .review
        guard let (job, lease) = finalization else { return }
        finalization = nil
        prepareEdit(for: take, job: job, lease: lease, recovering: false)
    }

    private func rememberPendingRequest(_ store: SessionStore) {
        var requests = UserDefaults.standard.stringArray(forKey: Self.recoveryKey) ?? []
        if !requests.contains(store.requestURL.path) {
            requests.append(store.requestURL.path)
            UserDefaults.standard.set(requests, forKey: Self.recoveryKey)
        }
    }

    private func forgetCompletedRequest(_ store: SessionStore) {
        guard (try? store.pendingEditIDs().isEmpty) == true else { return }
        var requests = UserDefaults.standard.stringArray(forKey: Self.recoveryKey) ?? []
        requests.removeAll { $0 == store.requestURL.path }
        UserDefaults.standard.set(requests, forKey: Self.recoveryKey)
    }

    func restoreInterruptedEdits() {
        for path in UserDefaults.standard.stringArray(forKey: Self.recoveryKey) ?? [] {
            guard let pending = try? SessionStore(requestURL: URL(fileURLWithPath: path)) else { continue }
            if store == nil, draft.isEmpty, (try? pending.pendingEditIDs().isEmpty) == false {
                openRequest(pending.requestURL)
            } else {
                resumePendingEdits(in: pending)
            }
        }
    }

    func retryEdit(_ take: RecordingTake) {
        guard !busy, let store else { return }
        alertText = nil
        resumePendingEdits(in: store, retry: take.id)
    }

    private func resumePendingEdits(in pending: SessionStore, retry: String? = nil) {
        do {
            for id in try pending.pendingEditIDs() where retry == nil || id == retry {
                do {
                    guard !editingTakeIDs.contains(id), let (job, lease) = try pending.resumeEdit(id: id) else { continue }
                    let original = try pending.finalizeOriginal(job)
                    let journal = SegmentJournal(directory: original.deletingLastPathComponent(),
                                                 cues: PromptProgress(script: job.script).cues)
                    let take = ActiveTake(id: id, store: pending, mode: job.mode, script: job.script,
                                          temporary: original, final: original, journal: journal)
                    failedEditIDs.remove(id)
                    editingTakeIDs.insert(id)
                    prepareEdit(for: take, job: job, lease: lease, recovering: true)
                } catch {
                    failedEditIDs.insert(id)
                    report(error)
                }
            }
            forgetCompletedRequest(pending)
        } catch { report(error) }
    }

    private func prepareEdit(for take: ActiveTake, job: PendingEdit, lease: EditLease, recovering: Bool) {
        // Avoid competing encoders when a new take starts before the last export completes.
        let prior = lastEdit
        let work = Task.detached(priority: .utility) {
            await take.history.discardAudio()
            _ = await prior?.result
            defer { withExtendedLifetime(lease) {} }
            var checkpoint = job
            do {
                let (timeline, analysis) = try await Self.analyze(take, job: job, recovering: recovering)
                checkpoint.stage = .exporting
                checkpoint.analysis = analysis
                try take.store.checkpoint(checkpoint)
                try await Self.export(take, timeline: timeline, analysis: analysis)
            } catch {
                checkpoint.stage = .failed
                try? take.store.checkpoint(checkpoint)
                throw error
            }
        }
        lastEdit = work
        Task {
            defer {
                editingTakeIDs.remove(take.id)
                forgetCompletedRequest(take.store)
            }
            do {
                try await work.value
                if store?.directory == take.store.directory, let edit = try take.store.editedTake(id: take.id) {
                    edits[take.id] = edit
                }
            } catch {
                failedEditIDs.insert(take.id)
                if store?.directory == take.store.directory {
                    alertText = "Could not prepare the edited version. The original is available. \(error.localizedDescription)"
                }
            }
        }
    }

    private nonisolated static func analyze(
        _ take: ActiveTake, job: PendingEdit, recovering: Bool
    ) async throws -> (SegmentTimeline, EditAnalysis) {
        let directory = take.final.deletingLastPathComponent()
        if let analysis = job.analysis,
           let data = try? Data(contentsOf: directory.appendingPathComponent(analysis.timelineName)),
           let saved = try? JSONDecoder().decode(SegmentTimeline.self, from: data),
           saved.durationMs == job.durationMs, !saved.retained.isEmpty {
            return (saved, analysis)
        }
        var checkpoint = job
        checkpoint.stage = .analyzing
        checkpoint.analysis = nil
        try take.store.checkpoint(checkpoint)
        if recovering {
            try take.journal.restore(script: take.script)
            // Interrupted source passes are rebuilt from the immutable original.
            let partial = directory.appendingPathComponent(EditAnalysis.source.transcriptName)
            if FileManager.default.fileExists(atPath: partial.path) { try FileManager.default.removeItem(at: partial) }
        }
        let live = try await take.journal.finish(durationMs: job.durationMs, sourceTiming: job.hasSourceTiming)
        var timeline = live
        var analysis = EditAnalysis.live
        if !live.timingVerified, let source = try? await Self.reanalyzeSource(for: take, durationMs: job.durationMs),
           source.timingVerified, source.segments.contains(where: { $0.boundary != nil }) {
            timeline = source
            analysis = .source
        }
        var boundaries: AcousticBoundaries?
        if !recovering, job.hasSourceTiming, let summary = await take.history.completedEnergy() {
            boundaries = summary.boundaries(durationMs: job.durationMs)
        }
        if boundaries == nil {
            boundaries = try? await SourceAudioActivity.boundaries(at: take.final, durationMs: job.durationMs)
        }
        timeline = timeline.verifyingSplices(with: boundaries, reusing: analysis == .live ? take.journal.settledPasses : [:])
        if let boundaries {
            if analysis == .live, timeline.needsParagraphReview,
               let source = try? await Self.reanalyzeSource(for: take, durationMs: job.durationMs, reviewingFile: true) {
                let recovered = timeline.incorporatingVerifiedParagraphs(from: source, confirmingWith: boundaries)
                if recovered.retained != timeline.retained {
                    timeline = recovered
                    analysis = .source
                }
            }
            if take.locale.language.languageCode?.identifier == "zh",
               !take.journal.matchesSingleReading(of: take.script, timeline: timeline),
               let recovered = try? await MandarinRetakeReview.apply(
                   to: timeline, original: take.final, script: take.script, locale: take.locale,
                   boundaries: boundaries, sidecarsAt: directory, liveTimingVerified: live.timingVerified
               ), recovered.retained != timeline.retained {
                timeline = recovered
                analysis = .source
            }
            let transcript = directory.appendingPathComponent(analysis.transcriptName)
            // Only source-clock transcripts can corroborate that brief
            // sounds at the edges are outside the spoken material.
            let timedSpeech: [PromptProgress.CaptureSpan]
            if !timeline.timingVerified { timedSpeech = [] }
            else if analysis == .live { timedSpeech = take.journal.cachedSpeech }
            else { timedSpeech = (try? SegmentJournal.speechSpans(at: transcript)) ?? [] }
            timeline = timeline.shorteningPauses(with: boundaries, speech: timedSpeech)
        }
        let path = directory.appendingPathComponent(analysis.timelineName)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(timeline).write(to: path, options: .atomic)
        return (timeline, analysis)
    }

    private nonisolated static func export(
        _ take: ActiveTake, timeline: SegmentTimeline, analysis: EditAnalysis
    ) async throws {
        let output = take.final.deletingLastPathComponent()
            .appendingPathComponent("edited-\(UUID().uuidString.lowercased())")
            .appendingPathExtension(take.final.pathExtension)
        do {
            let duration = try await EditedMedia.export(
                original: take.final, output: output, mode: take.mode, timeline: timeline,
                camera: take.mode == .video ? try CameraEffects.load(in: take.final.deletingLastPathComponent()) : nil
            )
            try take.store.publishEditedTake(
                id: take.id, file: output, durationMs: duration, cutCount: timeline.appliedCutCount, analysis: analysis
            )
        } catch {
            try? FileManager.default.removeItem(at: output)
            throw error
        }
    }

    private static func reanalyzeSource(
        for take: ActiveTake, durationMs: Int, reviewingFile: Bool = false
    ) async throws -> SegmentTimeline {
        let progress = await Task.detached(priority: .utility) { PromptProgress(script: take.script) }.value
        let matcher = SpeechMatcher(progress)
        let journal = SegmentJournal(directory: take.final.deletingLastPathComponent(), cues: progress.cues, analysis: .source)
        let audio = try await PromptSpeech.sourceAudio(at: take.final)
        try await PromptSpeech.run(locale: take.locale, audio: audio, reviewingFile: reviewingFile) { update in
            guard case let .transcript(text, true, timing) = update else { return }
            let aligned = await matcher.receive(text, isFinal: true, timing: timing)
            journal.append(text: text, timing: timing, events: aligned.events)
        }
        return try await journal.finish(durationMs: durationMs, sourceTiming: true)
    }

    private func startPrompt(audio: AsyncStream<AnalyzerInput>?, for take: ActiveTake) {
        guard matcher != nil, let audio else {
            promptState = .unavailable
            return
        }
        let locale = take.locale
        let id = take.id
        let history = take.history
        promptAudioHistory = history
        promptTask = Task.detached(priority: .userInitiated) { [weak self] in
            do {
                try await PromptSpeech.run(locale: locale, audio: audio.map { await history.retain($0) }) { [weak self] update in
                    await self?.receivePrompt(update, takeID: id)
                }
            } catch {
                guard !Task.isCancelled else { return }
                await self?.promptUnavailable(takeID: id)
            }
        }
    }

    private func receivePrompt(_ update: PromptSpeech.Update, takeID: String) async {
        guard let take = activeTake, take.id == takeID,
              phase == .recording || phase == .paused || phase == .saving else { return }
        switch update {
        case .ready: promptState = .ready
        case let .transcript(text, isFinal, timing):
            guard let matcher else { return }
            promptRevision += 1
            let revision = promptRevision
            let progress = await matcher.receive(text, isFinal: isFinal, timing: timing)
            guard activeTake?.id == takeID, !Task.isCancelled else { return }
            if isFinal {
                confirmedRetakeCount = progress.retakeCount
                take.journal.append(text: text, timing: timing, events: progress.events,
                                    revision: revision, history: take.history) { [weak self] cue, version, state in
                    guard let self, self.activeTake?.id == takeID,
                          version >= self.paragraphRevisions[cue, default: 0] else { return }
                    self.paragraphRevisions[cue] = version
                    self.paragraphStates[cue] = state
                }
            }
            guard revision > (latestSnapshot?.revision ?? 0) else { return }
            latestSnapshot?.update(progress, revision: revision)
            if isFinal, phase == .recording || phase == .paused {
                scheduleEndingReviews(progress.endingReviews, for: take)
            }
            if phase == .recording || phase == .saving {
                presentRetake(progress, isFinal: isFinal)
                readingSnapshot = latestSnapshot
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
                      await self.matcher?.confirm(review, transcript: transcript) == true,
                      self.activeTake?.id == take.id, !Task.isCancelled
                else { continue }
                if self.latestSnapshot?.confirmEnding(review, with: transcript) == true,
                   self.phase == .recording {
                    self.readingSnapshot = self.latestSnapshot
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
        matcher = nil
        paragraphStates = [:]
        paragraphRevisions = [:]
        readingSnapshot = nil
        latestSnapshot = nil
    }
}

/// A single consumer keeps provisional recognition separate from stable edits.
private actor SpeechMatcher {
    private var committed: PromptProgress
    init(_ initial: PromptProgress) { committed = initial }

    func receive(_ text: String, isFinal: Bool, timing: [PromptProgress.TimedText]) -> PromptProgress {
        var next = committed
        next.receive(text, isFinal: isFinal, timing: timing)
        if isFinal { committed = next }
        return next
    }

    func confirm(_ review: PromptProgress.EndingReview, transcript: [PromptProgress.TimedText]) -> Bool {
        committed.confirmEnding(review, with: transcript)
    }
}
