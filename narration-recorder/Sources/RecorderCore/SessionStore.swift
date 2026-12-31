import CryptoKit
import Darwin
import Foundation

public enum SessionPhase: String, Codable, Sendable {
    case opening
    case readyToRecord = "ready_to_record"
    case busy
    case recording
    case paused
    case review
    case submitted
    case cancelled
    case failed
}

public struct RecordingTake: Codable, Equatable, Sendable {
    public let id: String
    public let media: String
    public let durationMs: Int
    public let mode: RecordingMode
    public let recordedAt: Date?
    public fileprivate(set) var number: Int? = nil
    var originalStamp: MediaStamp? = nil
}

public struct SessionState: Codable, Sendable {
    public let schemaVersion: Int
    public var phase: SessionPhase
    public var takes: [RecordingTake]
    public var selectedTakeId: String?
    public var manifestPath: String?
    public var failure: String?
    var pendingHandoffId: String?
    var lastTakeNumber: Int?

    fileprivate init() {
        schemaVersion = 1
        phase = .opening
        takes = []
    }
}

public enum EditAnalysis: String, Codable, Equatable, Sendable {
    case live, source

    public var timelineName: String {
        self == .live ? "segment-timeline.json" : "source-timeline.json"
    }

    public var transcriptName: String {
        self == .live ? "transcript.jsonl" : "source-transcript.jsonl"
    }
}

public struct EditedTake: Codable, Equatable, Sendable {
    public let media: String
    public let durationMs: Int
    public let cutCount: Int
    private let analysis: EditAnalysis?
    fileprivate var hasPlaybackTranscript: Bool?
    var editedStamp: MediaStamp?
    var timelineDigest: Data?

    public var selectedAnalysis: EditAnalysis { analysis ?? .live }

    init(media: String, durationMs: Int, cutCount: Int, analysis: EditAnalysis) {
        self.media = media
        self.durationMs = durationMs
        self.cutCount = cutCount
        self.analysis = analysis == .live ? nil : analysis
    }
}

public struct HandoffManifest: Codable, Sendable {
    public struct Selection: Codable, Equatable, Sendable {
        public let cardId: String
        public let takeId: String
        public let script: String
        public let media: String
        public let mediaType: String
        public let tracks: [String]
        public let durationMs: Int
        public let originalMedia: String?
        public let editTimeline: String?
        public fileprivate(set) var timedTranscript: String?
        public fileprivate(set) var timedTranscriptClock: String?
        public fileprivate(set) var playbackTranscript: String?
        public let repairID: UUID?
        public let repairReport: String?
        public let repairOfEdited: Bool?
    }

    public let schemaVersion: Int
    public let recordingId: String
    public let handoffId: String
    public let sourceRevision: Int
    public let layout: String
    public let submittedAt: String
    public fileprivate(set) var selections: [Selection]
}

public struct SessionStore: Sendable {
    public let request: RecordingRequest
    public let directory: URL
    public let requestURL: URL
    public let id: String

    public var workspace: URL {
        directory.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    }

    private static let requestName = "request.narrationrequest"

    public static func prepare(request: RecordingRequest, workspace: URL) throws -> SessionStore {
        try request.validate()
        let root = try recordingsDirectory(workspace: workspace, create: true)
        let id = sessionID(for: request)
        let directory = try checkedDirectory(root.appendingPathComponent(id), create: true)
        let requestURL = directory.appendingPathComponent(requestName)
        try locked(in: directory) {
            if try itemType(at: requestURL) != nil {
                let existing = try readRequest(at: requestURL)
                guard existing == request else { throw RecorderError.requestConflict }
            } else {
                let source = directory.appendingPathComponent("source.txt")
                let state = directory.appendingPathComponent("state.json")
                try writeOnce(Data(request.text.utf8), to: source)
                try writeOnce(encode(SessionState()), to: state)
                try writeOnce(encode(request), to: requestURL)
            }
        }
        return try SessionStore(requestURL: requestURL)
    }

    public static func open(workspace: URL, id: String) throws -> SessionStore {
        try checkComponent(id)
        let root = try recordingsDirectory(workspace: workspace, create: false)
        let directory = try checkedDirectory(root.appendingPathComponent(id), create: false)
        return try SessionStore(requestURL: directory.appendingPathComponent(requestName))
    }

    public init(requestURL: URL) throws {
        guard requestURL.isFileURL, requestURL.lastPathComponent == Self.requestName else {
            throw RecorderError.invalidPath(requestURL.path)
        }
        let suppliedDirectory = requestURL.deletingLastPathComponent()
        let suppliedRoot = suppliedDirectory.deletingLastPathComponent()
        let workspace = suppliedRoot.deletingLastPathComponent().deletingLastPathComponent()
        let root = try Self.recordingsDirectory(workspace: workspace, create: false)
        guard suppliedRoot.resolvingSymlinksInPath().path == root.path else {
            throw RecorderError.invalidPath(requestURL.path)
        }
        let directory = try Self.checkedDirectory(root.appendingPathComponent(suppliedDirectory.lastPathComponent), create: false)
        let document = directory.appendingPathComponent(Self.requestName)
        let request = try Self.readRequest(at: document)
        let id = Self.sessionID(for: request)
        guard directory.lastPathComponent == id else { throw RecorderError.invalidPath(requestURL.path) }
        self.request = request
        self.directory = directory
        self.requestURL = document
        self.id = id
    }

    public func state() throws -> SessionState {
        try Self.locked(in: directory) { try currentState() }
    }

    /// Clear only the previous launch's terminal state, under the session lock.
    public func prepareForLaunch() throws -> SessionPhase {
        try Self.locked(in: directory) {
            var state = try currentState()
            if state.phase == .busy || state.phase == .failed {
                state.phase = .opening
                state.failure = nil
                state.manifestPath = nil
                try save(state)
            }
            return state.phase
        }
    }

    public func setPhase(_ phase: SessionPhase, failure: String? = nil) throws {
        try Self.locked(in: directory) {
            guard phase != .submitted else {
                throw RecorderError.invalidRequest("Submit a completed take to publish a handoff.")
            }
            var state = try currentState()
            state.phase = phase
            state.failure = failure
            if phase == .review || phase == .recording {
                state.manifestPath = nil
            }
            try save(state)
        }
    }

    public func makeTakeURL(id: String, mode: RecordingMode) throws -> URL {
        try Self.locked(in: directory) {
            let folder = try takeDirectory(id: id, create: true)
            let url = folder.appendingPathComponent("original.\(mode.fileExtension)")
            guard try Self.itemType(at: url) == nil else { throw RecorderError.alreadyExists(url.path) }
            return url
        }
    }

    public func completeTake(id: String, mode: RecordingMode, durationMs: Int, script: String, recordedAt: Date? = nil) throws {
        try Self.locked(in: directory) {
            let folder = try takeDirectory(id: id, create: false)
            guard durationMs > 0 else { throw RecorderError.invalidTake("The take has no duration.") }
            let media = folder.appendingPathComponent("original.\(mode.fileExtension)")
            try Self.requireNonemptyFile(at: media)
            let text = try RecordingRequest.normalizedText(script, format: .plainText)
            let scriptURL = folder.appendingPathComponent("script.txt")
            var state = try currentState()
            let existing = state.takes.first { $0.id == id }
            let date = existing == nil ? recordedAt ?? Self.fileDate(media) ?? .now : existing?.recordedAt
            let number = (state.lastTakeNumber ?? state.takes.count) + 1
            var take = RecordingTake(
                id: id, media: mediaPath(for: id, mode: mode), durationMs: durationMs, mode: mode,
                recordedAt: date, number: existing == nil ? number : existing?.number
            )
            if mode == .video && (existing == nil || existing?.originalStamp != nil) {
                take.originalStamp = try MediaStamp(media)
            }
            if let existing {
                guard existing == take, try Data(contentsOf: Self.regularFile(scriptURL)) == Data(text.utf8) else {
                    throw RecorderError.alreadyExists(folder.path)
                }
                return
            }
            try Self.writeOnce(Data(text.utf8), to: scriptURL)
            state.takes.append(take)
            state.lastTakeNumber = number
            state.selectedTakeId = take.id
            state.phase = .review
            state.manifestPath = nil
            state.failure = nil
            try save(state)
        }
    }

    public func selectTake(id: String) throws {
        try Self.locked(in: directory) {
            var state = try currentState()
            guard let take = state.takes.first(where: { $0.id == id }) else {
                throw RecorderError.invalidTake("Take \(id) was not found.")
            }
            _ = try selection(for: take)
            guard state.selectedTakeId != id else { return }
            state.selectedTakeId = id
            state.phase = .review
            state.manifestPath = nil
            state.failure = nil
            try save(state)
        }
    }

    public func deleteTake(id: String) throws {
        try deleteTake(id: id) { folder in
            try FileManager.default.trashItem(at: folder, resultingItemURL: nil)
        }
    }

    // Keep the session usable if Finder cannot move the take to the Trash.
    func deleteTake(id: String, recycle: (URL) throws -> Void) throws {
        try Self.locked(in: directory) {
            let previous = try currentState()
            guard ![.busy, .recording, .paused].contains(previous.phase),
                  let index = previous.takes.firstIndex(where: { $0.id == id })
            else { throw RecorderError.invalidTake("This take is unavailable for deletion.") }

            let deliveries = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
                .filter { $0.lastPathComponent.hasPrefix("delivery_") && $0.pathExtension == "json" }
            for url in deliveries {
                let delivery = try Self.decode(HandoffManifest.self, at: url)
                if delivery.recordingId == self.id && delivery.selections.contains(where: { $0.takeId == id }) {
                    throw RecorderError.invalidTake("This take has already been sent to an agent.")
                }
            }

            let folder = try takeDirectory(id: id, create: false)
            guard let lease = try EditLease(folder: folder) else {
                throw RecorderError.invalidTake("The take is being edited.")
            }
            defer { withExtendedLifetime(lease) {} }
            var state = previous
            for offset in state.takes.indices where state.takes[offset].number == nil {
                state.takes[offset].number = offset + 1
            }
            state.lastTakeNumber = state.lastTakeNumber ?? state.takes.count
            state.takes.remove(at: index)
            if state.selectedTakeId == id {
                state.selectedTakeId = state.takes.last?.id
                state.phase = state.takes.isEmpty ? .readyToRecord : .review
                state.failure = nil
            }
            try save(state)
            do {
                try recycle(folder)
            } catch {
                try save(previous)
                throw error
            }
        }
    }

    public func snapshot(handoffId: String? = nil) throws -> (state: SessionState, handoff: HandoffManifest?, url: URL?) {
        try Self.locked(in: directory) {
            let result = try loadState()
            if let handoffId {
                let delivery = try readHandoff(path: handoffId + ".json", takes: result.state.takes)
                return (result.state, delivery.manifest, delivery.url)
            }
            return (result.state, result.delivery?.manifest, result.delivery?.url)
        }
    }

    public func editedTake(id: String) throws -> EditedTake? {
        try Self.locked(in: directory) {
            try loadEditedTake(id: id)
        }
    }

    public func publishEditedTake(
        id: String, file: URL, durationMs: Int, cutCount: Int, analysis: EditAnalysis = .live
    ) throws {
        try Self.locked(in: directory) {
            guard durationMs > 0, cutCount >= 0,
                  let take = try storedState().takes.first(where: { $0.id == id })
            else { throw RecorderError.invalidTake("The edited take has no finalized original.") }
            let folder = try takeDirectory(id: id, create: false)
            let name = file.lastPathComponent
            try Self.checkComponent(name)
            guard file == folder.appendingPathComponent(name), name.hasPrefix("edited-"),
                  file.pathExtension == take.mode.fileExtension
            else { throw RecorderError.invalidPath(file.path) }
            try Self.requireNonemptyFile(at: file)
            try Self.requireNonemptyFile(at: folder.appendingPathComponent(analysis.timelineName))
            guard try Self.itemType(at: folder.appendingPathComponent("edit.json")) == nil else {
                throw RecorderError.invalidTake("This edit has already been published.")
            }
            var edit = EditedTake(media: "takes/\(id)/\(name)", durationMs: durationMs, cutCount: cutCount, analysis: analysis)
            if take.mode == .video {
                edit.editedStamp = try MediaStamp(file)
                edit.timelineDigest = Data(SHA256.hash(data: try Data(contentsOf: folder.appendingPathComponent(analysis.timelineName))))
            }
            if (try? publishCaptions(in: folder, analysis: analysis, durationMs: durationMs)) == true {
                edit.hasPlaybackTranscript = true
            }
            try Self.writeOnce(Self.encode(edit), to: folder.appendingPathComponent("edit.json"))
            try? FileManager.default.removeItem(at: folder.appendingPathComponent("edit-job.json"))
        }
    }

    /// Optional sidecar. A failure here must not invalidate an exported recording.
    private func publishCaptions(in folder: URL, analysis: EditAnalysis, durationMs: Int) throws -> Bool {
        let transcript = folder.appendingPathComponent(analysis.transcriptName)
        if let timeline = try? Self.decode(SegmentTimeline.self, at: folder.appendingPathComponent(analysis.timelineName)),
           timeline.timingVerified, let source = try? Self.regularFile(transcript),
           let content = try? Data(contentsOf: source),
           let mapped = try? timeline.playbackTranscript(from: content, durationMs: durationMs), !mapped.isEmpty {
            var captions = mapped
            if analysis == .source,
               let live = try? Self.decode(SegmentTimeline.self, at: folder.appendingPathComponent(EditAnalysis.live.timelineName)),
               live.timingVerified,
               let journal = try? Self.regularFile(folder.appendingPathComponent(EditAnalysis.live.transcriptName)),
               let original = try? Data(contentsOf: journal),
               let alternate = try? timeline.playbackTranscript(from: original, durationMs: durationMs),
               let scriptURL = try? Self.regularFile(folder.appendingPathComponent("script.txt")),
               let script = try? String(contentsOf: scriptURL, encoding: .utf8),
               let recovered = try? CaptionRecovery.recover(mapped, live: alternate, script: script) {
                captions = recovered
            }
            try captions.write(to: folder.appendingPathComponent("playback-transcript.jsonl"), options: .atomic)
            return true
        }
        return false
    }

    private func loadEditedTake(id: String) throws -> EditedTake? {
        let folder = try takeDirectory(id: id, create: false)
        let metadata = folder.appendingPathComponent("edit.json")
        guard try Self.itemType(at: metadata) != nil else { return nil }
        let edit = try Self.decode(EditedTake.self, at: metadata)
        let name = String(edit.media.split(separator: "/").last ?? "")
        try Self.checkComponent(name)
        guard edit.durationMs > 0, edit.cutCount >= 0, name.hasPrefix("edited-"),
              edit.media == "takes/\(id)/\(name)"
        else { throw RecorderError.invalidTake("The edited take metadata is invalid.") }
        try Self.requireNonemptyFile(at: folder.appendingPathComponent(name))
        try Self.requireNonemptyFile(at: folder.appendingPathComponent(edit.selectedAnalysis.timelineName))
        return edit
    }

    public struct ApprovedRepair: Codable, Equatable, Sendable {
        public let id: UUID
        public let edited: Bool
        public var folder: String { "repair-" + id.uuidString }
    }

    private func repairFolder(_ takeID: String, _ repair: ApprovedRepair) throws -> URL {
        let folder = try takeDirectory(id: takeID, create: false)
        let path = try Self.checkedDirectory(folder.appendingPathComponent(repair.folder), create: false)
        try Self.requireNonemptyFile(at: path.appendingPathComponent("narration.edited.wav"))
        try Self.requireNonemptyFile(at: NoiseReduction.reportURL(in: path))
        return path
    }

    public func approveRepair(takeID: String, id: UUID, edited: Bool) throws -> ApprovedRepair {
        try Self.locked(in: directory) {
            var state = try currentState()
            guard state.selectedTakeId == takeID, [.review, .submitted, .failed].contains(state.phase),
                  let take = state.takes.first(where: { $0.id == takeID && $0.mode == .audio }) else {
                throw RecorderError.invalidTake("Select a saved audio take.")
            }
            let repair = ApprovedRepair(id: id, edited: edited)
            let folder = try repairFolder(takeID, repair)
            let report = try Self.decode(NoiseReduction.Report.self, at: NoiseReduction.reportURL(in: folder))
            let selection = try selection(for: take, useEdited: edited)
            guard URL(fileURLWithPath: report.baseline).standardizedFileURL == directory.appendingPathComponent(selection.media).standardizedFileURL,
                  !report.regions.isEmpty else { throw RecorderError.invalidTake("Repair belongs to another recording.") }
            let data = try Self.encode(repair)
            try Self.writeOnce(data, to: folder.appendingPathComponent("approved.json"))
            try data.write(to: folder.deletingLastPathComponent().appendingPathComponent("latest-repair.json"), options: .atomic)
            if state.phase == .submitted {
                state.phase = .review
                state.manifestPath = nil
                try save(state)
            }
            return repair
        }
    }

    public func latestRepair(takeID: String) throws -> ApprovedRepair {
        let take = try takeDirectory(id: takeID, create: false)
        let repair = try Self.decode(ApprovedRepair.self, at: take.appendingPathComponent("latest-repair.json"))
        let path = try repairFolder(takeID, repair)
        guard try Self.decode(ApprovedRepair.self, at: path.appendingPathComponent("approved.json")) == repair
        else { throw RecorderError.invalidTake("Missing repair approval.") }
        return repair
    }

    public func submit(useEdited: Bool = false, expectedTakeID: String? = nil, repairID: UUID? = nil) throws -> URL {
        try Self.locked(in: directory) {
            var state = try currentState()
            if let expectedTakeID, expectedTakeID != state.selectedTakeId {
                throw RecorderError.invalidTake("The selected take has changed. Select it again before sending.")
            }
            if state.phase == .submitted, let path = state.manifestPath {
                return try manifestURL(path: path)
            }
            guard state.phase == .review || state.phase == .failed,
                  let take = state.takes.first(where: { $0.id == state.selectedTakeId })
            else { throw RecorderError.noSelection }
            let selection = try selection(for: take, useEdited: useEdited, repairID: repairID)
            let handoff = HandoffManifest(
                schemaVersion: 1,
                recordingId: id,
                handoffId: "delivery_" + UUID().uuidString.lowercased(),
                sourceRevision: 1,
                layout: "whole",
                submittedAt: Date.now.ISO8601Format(),
                selections: [selection]
            )
            state.pendingHandoffId = handoff.handoffId
            try save(state)
            let path = handoff.handoffId + ".json"
            let url = try manifestURL(path: path)
            try Self.writeOnce(Self.encode(handoff), to: url)
            state.pendingHandoffId = nil
            state.manifestPath = path
            state.phase = .submitted
            state.failure = nil
            try save(state)
            return url
        }
    }

    private func selection(for take: RecordingTake, useEdited: Bool = false, repairID: UUID? = nil) throws -> HandoffManifest.Selection {
        let folder = try takeDirectory(id: take.id, create: false)
        guard take.durationMs > 0, take.media == mediaPath(for: take.id, mode: take.mode) else {
            throw RecorderError.invalidTake("The take record has invalid media metadata.")
        }
        try Self.requireNonemptyFile(at: folder.appendingPathComponent("original.\(take.mode.fileExtension)"))
        try Self.requireNonemptyFile(at: folder.appendingPathComponent("script.txt"))
        let edited = useEdited ? try loadEditedTake(id: take.id) : nil
        guard !useEdited || edited != nil else {
            throw RecorderError.invalidTake("The selected edit is unavailable. Select Original to send the recording.")
        }
        let analysis = edited?.selectedAnalysis ?? .live
        let transcript = folder.appendingPathComponent(analysis.transcriptName)
        let hasTranscript = edited != nil && (try? Self.requireNonemptyFile(at: transcript)) != nil &&
            (try? Self.decode(SegmentTimeline.self, at: folder.appendingPathComponent(analysis.timelineName)))?.timingVerified == true
        let hasCaptions = edited?.hasPlaybackTranscript == true &&
            (try? Self.requireNonemptyFile(at: folder.appendingPathComponent("playback-transcript.jsonl"))) != nil
        var repairPath: String?
        var reportName: String?
        if let repairID {
            let repair = ApprovedRepair(id: repairID, edited: useEdited)
            let path = try repairFolder(take.id, repair)
            guard take.mode == .audio,
                  try Self.decode(ApprovedRepair.self, at: path.appendingPathComponent("approved.json")) == repair
            else { throw RecorderError.invalidTake("Repair has not been approved.") }
            reportName = NoiseReduction.reportURL(in: path).lastPathComponent
            repairPath = "takes/\(take.id)/\(repair.folder)/"
        }
        return HandoffManifest.Selection(
            cardId: "whole", takeId: take.id, script: "takes/\(take.id)/script.txt",
            media: repairPath.map { $0 + "narration.edited.wav" } ?? edited?.media ?? take.media, mediaType: take.mode.mediaType, tracks: take.mode.tracks,
            durationMs: edited?.durationMs ?? take.durationMs,
            originalMedia: edited == nil && repairID == nil ? nil : take.media,
            editTimeline: edited.map { _ in "takes/\(take.id)/\(analysis.timelineName)" },
            timedTranscript: hasTranscript
                ? "takes/\(take.id)/\(analysis.transcriptName)" : nil,
            timedTranscriptClock: hasTranscript ? "original" : nil,
            playbackTranscript: hasCaptions ? "takes/\(take.id)/playback-transcript.jsonl" : nil,
            repairID: repairID, repairReport: repairPath.flatMap { prefix in reportName.map { prefix + $0 } },
            repairOfEdited: repairID == nil ? nil : useEdited
        )
    }

    private func mediaPath(for id: String, mode: RecordingMode) -> String {
        "takes/\(id)/original.\(mode.fileExtension)"
    }

    private func takeDirectory(id: String, create: Bool) throws -> URL {
        try Self.checkComponent(id)
        let takes = try Self.checkedDirectory(directory.appendingPathComponent("takes"), create: create)
        return try Self.checkedDirectory(takes.appendingPathComponent(id), create: create)
    }

    private func currentState() throws -> SessionState {
        try loadState().state
    }

    private func loadState() throws -> (state: SessionState, delivery: (manifest: HandoffManifest, url: URL)?) {
        var state = try storedState()
        if let pending = state.pendingHandoffId {
            let path = pending + ".json"
            let url = try manifestURL(path: path)
            if try Self.itemType(at: url) != nil {
                state.manifestPath = path
                state.phase = .submitted
            }
            state.pendingHandoffId = nil
            try save(state)
        }
        if state.phase == .submitted {
            do {
                guard let path = state.manifestPath else { throw RecorderError.noSelection }
                let delivery = try readHandoff(path: path, takes: state.takes)
                guard delivery.manifest.selections.first?.takeId == state.selectedTakeId else {
                    throw RecorderError.invalidTake("The handoff manifest does not match the selected take.")
                }
                return (state, delivery)
            } catch {
                state.phase = .failed
                state.failure = error.localizedDescription
                state.manifestPath = nil
            }
        }
        return (state, nil)
    }

    private func storedState() throws -> SessionState {
        let state = try Self.decode(SessionState.self, at: directory.appendingPathComponent("state.json"))
        guard state.schemaVersion == 1 else {
            throw RecorderError.invalidRequest("Unsupported state schema version \(state.schemaVersion).")
        }
        return state
    }

    private func readHandoff(path: String, takes: [RecordingTake]) throws -> (manifest: HandoffManifest, url: URL) {
        let url = try manifestURL(path: path)
        var manifest = try Self.decode(HandoffManifest.self, at: url)
        let mismatch = RecorderError.invalidTake("The handoff manifest does not match a finalized take.")
        guard manifest.schemaVersion == 1, manifest.recordingId == id,
              manifest.handoffId + ".json" == path, manifest.layout == "whole",
              manifest.selections.count == 1, var item = manifest.selections.first,
              let take = takes.first(where: { $0.id == item.takeId }) else { throw mismatch }
        let edited = item.repairOfEdited ?? (item.originalMedia != nil)
        let expected = try selection(for: take, useEdited: edited, repairID: item.repairID)
        // Keep the published manifest immutable. Omit unavailable optional files from
        // the receipt only after validating their paths against the selected edit.
        if edited, let edit = try loadEditedTake(id: take.id) {
            let prefix = "takes/\(take.id)/"
            if expected.timedTranscript == nil,
               item.timedTranscript == prefix + edit.selectedAnalysis.transcriptName,
               item.timedTranscriptClock == "original" {
                item.timedTranscript = nil
                item.timedTranscriptClock = nil
            }
            if expected.playbackTranscript == nil, edit.hasPlaybackTranscript == true,
               item.playbackTranscript == prefix + "playback-transcript.jsonl" {
                item.playbackTranscript = nil
            }
        }
        guard item == expected else { throw mismatch }
        manifest.selections = [item]
        return (manifest, url)
    }

    private func save(_ state: SessionState) throws {
        let url = directory.appendingPathComponent("state.json")
        _ = try Self.regularFile(url)
        try Self.encode(state).write(to: url, options: .atomic)
    }

    private func manifestURL(path: String) throws -> URL {
        try Self.checkComponent(path)
        guard path.hasPrefix("delivery_"), path.hasSuffix(".json") else {
            throw RecorderError.invalidPath(path)
        }
        return directory.appendingPathComponent(path)
    }

    private static func sessionID(for request: RecordingRequest) -> String {
        let digest = SHA256.hash(data: Data(request.requestId.utf8))
        return "rec_" + digest.map { String(format: "%02x", $0) }.joined()
    }

    private static func recordingsDirectory(workspace: URL, create: Bool) throws -> URL {
        guard workspace.isFileURL, workspace.path.hasPrefix("/") else { throw RecorderError.invalidPath(workspace.path) }
        let root = try checkedDirectory(workspace.standardizedFileURL.resolvingSymlinksInPath(), create: false)
        let narration = try checkedDirectory(root.appendingPathComponent("narration"), create: create)
        return try checkedDirectory(narration.appendingPathComponent("recordings"), create: create)
    }

    private static func checkComponent(_ value: String) throws {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.")
        guard !value.isEmpty, value.utf8.count <= 200, value != ".", value != "..",
              value.unicodeScalars.allSatisfy(allowed.contains)
        else { throw RecorderError.invalidPath(value) }
    }

    private static func checkedDirectory(_ url: URL, create: Bool) throws -> URL {
        if create, try itemType(at: url) == nil {
            do {
                try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
            } catch {
                guard try itemType(at: url) == .typeDirectory else { throw error }
            }
        }
        guard let type = try itemType(at: url) else { throw RecorderError.notFound(url.path) }
        guard type == .typeDirectory else { throw RecorderError.invalidPath(url.path) }
        return url
    }

    private static func regularFile(_ url: URL) throws -> URL {
        guard let type = try itemType(at: url) else { throw RecorderError.notFound(url.path) }
        guard type == .typeRegular else { throw RecorderError.invalidPath(url.path) }
        return url
    }

    private static func requireNonemptyFile(at url: URL) throws {
        let file = try regularFile(url)
        let attributes = try FileManager.default.attributesOfItem(atPath: file.path)
        guard let size = attributes[.size] as? NSNumber, size.int64Value > 0, FileManager.default.isReadableFile(atPath: file.path) else {
            throw RecorderError.invalidTake("The finalized file is empty or unreadable: \(file.lastPathComponent)")
        }
    }

    private static func itemType(at url: URL) throws -> FileAttributeType? {
        do {
            return try FileManager.default.attributesOfItem(atPath: url.path)[.type] as? FileAttributeType
        } catch let error as CocoaError where error.code == .fileNoSuchFile || error.code == .fileReadNoSuchFile {
            return nil
        }
    }

    private static func locked<T>(in directory: URL, _ operation: () throws -> T) throws -> T {
        _ = try checkedDirectory(directory, create: false)
        let path = directory.appendingPathComponent(".lock").path
        let descriptor = Darwin.open(path, O_CREAT | O_RDONLY | O_NOFOLLOW | O_NONBLOCK, 0o600)
        guard descriptor >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        defer { _ = Darwin.close(descriptor) }
        var attributes = stat()
        guard fstat(descriptor, &attributes) == 0, attributes.st_mode & S_IFMT == S_IFREG else {
            throw RecorderError.invalidPath(path)
        }
        while flock(descriptor, LOCK_EX) != 0 {
            guard errno == EINTR else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        }
        return try operation()
    }

    private static func readRequest(at url: URL) throws -> RecordingRequest {
        try decode(RecordingRequest.self, at: url)
    }

    private static func decode<T: Decodable>(_ type: T.Type, at url: URL) throws -> T {
        try JSONDecoder().decode(type, from: Data(contentsOf: regularFile(url)))
    }

    private static func encode<T: Encodable>(_ value: T) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return try encoder.encode(value)
    }

    private static func writeOnce(_ data: Data, to url: URL) throws {
        if try itemType(at: url) != nil {
            guard try Data(contentsOf: regularFile(url)) == data else { throw RecorderError.alreadyExists(url.path) }
            return
        }
        // Every caller holds the session lock, so the existence check and atomic rename are serialized.
        try data.write(to: url, options: .atomic)
    }
}

extension SessionStore {
    static func recordedSessionIDs(in workspace: URL) throws -> [String] {
        let root: URL
        do {
            root = try recordingsDirectory(workspace: workspace, create: false)
        } catch RecorderError.notFound {
            _ = try checkedDirectory(workspace, create: false)
            return []
        }
        return try FileManager.default.contentsOfDirectory(atPath: root.path)
            .filter { $0.hasPrefix("rec_") }
    }

    func libraryProject() throws -> RecordedProject? {
        // State is replaced atomically. Browsing does not repair or change a pending handoff.
        let state = try storedState()
        guard !state.takes.isEmpty else { return nil }
        let takes = state.takes.enumerated().map { index, take in
            let folder = try? takeDirectory(id: take.id, create: false)
            let script = folder?.appendingPathComponent("script.txt")
            var media: URL?
            if let folder, take.media == mediaPath(for: take.id, mode: take.mode) {
                let file = folder.appendingPathComponent("original.\(take.mode.fileExtension)")
                if (try? Self.requireNonemptyFile(at: file)) != nil { media = file }
            }
            let edit = try? loadEditedTake(id: take.id)
            return LibraryTake(
                id: take.id, number: take.number ?? index + 1, mode: take.mode, durationMs: take.durationMs,
                recordedAt: take.recordedAt ?? media.flatMap(Self.fileDate),
                mediaURL: media, editedMediaURL: edit.map { directory.appendingPathComponent($0.media) },
                editedDurationMs: edit?.durationMs,
                timelineURL: edit.flatMap { value in
                    folder.flatMap { try? Self.regularFile($0.appendingPathComponent(value.selectedAnalysis.timelineName)) }
                }, scriptURL: script.flatMap { try? Self.regularFile($0) }
            )
        }
        return RecordedProject(
            id: directory, workspace: workspace, title: request.title,
            recordedAt: takes.compactMap(\.recordedAt).max(), originalScript: request.text,
            takes: takes, selectedTakeID: state.selectedTakeId
        )
    }

    private static func fileDate(_ url: URL) -> Date? {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path) else { return nil }
        return (attributes[.creationDate] ?? attributes[.modificationDate]) as? Date
    }
}

/// An OS lock is released on process exit even if an export was interrupted.
public final class EditLease: Sendable {
    private let descriptor: Int32

    fileprivate init?(folder: URL) throws {
        let path = folder.appendingPathComponent(".edit.lock").path
        let fd = Darwin.open(path, O_CREAT | O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
            let code = errno
            _ = Darwin.close(fd)
            if code == EWOULDBLOCK { return nil }
            throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
        }
        descriptor = fd
    }

    deinit { _ = Darwin.close(descriptor) }
}

public struct PendingEdit: Codable, Sendable {
    public enum Stage: String, Codable, Sendable { case captured, analyzing, exporting, failed }
    public let id: String
    public let mode: RecordingMode
    public let durationMs: Int
    public let hasSourceTiming: Bool
    public let script: String
    let captureName: String
    public var stage: Stage
    public var analysis: EditAnalysis?
}

extension SessionStore {
    public func beginFinalization(
        id: String, capture: URL, mode: RecordingMode, durationMs: Int, script: String, hasSourceTiming: Bool
    ) throws -> (PendingEdit, EditLease) {
        try Self.locked(in: directory) {
            let folder = try takeDirectory(id: id, create: false)
            guard let lease = try EditLease(folder: folder),
                  capture == folder.appendingPathComponent(capture.lastPathComponent),
                  capture.lastPathComponent.hasPrefix("capture-"), capture.pathExtension == mode.fileExtension,
                  durationMs > 0 else { throw RecorderError.invalidTake("The capture is unavailable.") }
            try Self.requireNonemptyFile(at: capture)
            let job = PendingEdit(id: id, mode: mode, durationMs: durationMs, hasSourceTiming: hasSourceTiming,
                                  script: script, captureName: capture.lastPathComponent, stage: .captured)
            try Self.writeOnce(Self.encode(job), to: folder.appendingPathComponent("edit-job.json"))
            return (job, lease)
        }
    }

    public func pendingEditIDs() throws -> [String] {
        let takes = directory.appendingPathComponent("takes")
        guard try Self.itemType(at: takes) == .typeDirectory else { return [] }
        return try FileManager.default.contentsOfDirectory(atPath: takes.path).filter { id in
            guard let folder = try? takeDirectory(id: id, create: false) else { return false }
            return try Self.itemType(at: folder.appendingPathComponent("edit-job.json")) == .typeRegular
        }
    }

    public func resumeEdit(id: String) throws -> (PendingEdit, EditLease)? {
        try Self.locked(in: directory) {
            let folder = try takeDirectory(id: id, create: false)
            guard let lease = try EditLease(folder: folder) else { return nil }
            let url = folder.appendingPathComponent("edit-job.json")
            guard try Self.itemType(at: url) != nil else { return nil }
            if try loadEditedTake(id: id) != nil {
                try FileManager.default.removeItem(at: url)
                return nil
            }
            let job = try Self.decode(PendingEdit.self, at: url)
            guard job.id == id else { throw RecorderError.invalidTake("Mismatched edit request.") }
            return (job, lease)
        }
    }

    /// Safe to replay after either the rename or the session-state write.
    public func finalizeOriginal(_ job: PendingEdit) throws -> URL {
        let folder = try takeDirectory(id: job.id, create: false)
        let original = folder.appendingPathComponent("original.\(job.mode.fileExtension)")
        if try Self.itemType(at: original) == nil {
            try Self.checkComponent(job.captureName)
            let capture = folder.appendingPathComponent(job.captureName)
            guard job.captureName.hasPrefix("capture-"), capture.pathExtension == job.mode.fileExtension else {
                throw RecorderError.invalidPath(capture.path)
            }
            try Self.requireNonemptyFile(at: capture)
            try FileManager.default.moveItem(at: capture, to: original)
        }
        try completeTake(id: job.id, mode: job.mode, durationMs: job.durationMs, script: job.script)
        return original
    }

    public func checkpoint(_ job: PendingEdit) throws {
        let folder = try takeDirectory(id: job.id, create: false)
        try Self.encode(job).write(to: folder.appendingPathComponent("edit-job.json"), options: .atomic)
    }
}
