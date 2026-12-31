import AppKit
import Darwin
import Foundation
import RecorderCore

private let usage = """
Usage:
  narration-recorder record --script path [--workspace path] [--title title] [--locale locale] [--timeout seconds] [--app path] [--prepare-only]
  narration-recorder record --id recording-id [--workspace path] [--timeout seconds] [--app path]
  narration-recorder open --request request.json --workspace path [--app path] [--prepare-only] [--json]
  narration-recorder status --workspace path --id recording-id [--handoff-id handoff-id] [--json]
  narration-recorder export-camera --workspace path --id recording-id --handoff-id handoff-id --take-id take-id --output new.mp4
    [--audio reviewed.wav --review review.json] [--aspect source|1:1|4:3|16:9|9:16]
    [--background content.mp4 [--corner top-left|top-right|bottom-left|bottom-right] [--width pixels] [--inset pixels]]
  narration-recorder wait --workspace path --id recording-id [--timeout seconds] [--json]
"""

private struct UsageError: LocalizedError {
    let errorDescription: String?

    init(_ message: String) {
        errorDescription = message
    }
}

private struct Invocation {
    enum Command: String {
        case record, open, status, wait
        case camera = "export-camera"
    }

    let values: [String: String]
    let command: Command
    let workspace: URL
    let request: URL?
    let script: URL?
    let title: String?
    let locale: String?
    let app: URL?
    let recordingID: String?
    let handoffID: String?
    let prepareOnly: Bool
    let timeout: Duration

    init(_ arguments: [String]) throws {
        guard let first = arguments.first, let command = Command(rawValue: first) else {
            throw UsageError("Specify record, open, status, export-camera, or wait.")
        }
        let valueOptions: Set<String>
        switch command {
        case .record: valueOptions = ["--workspace", "--script", "--title", "--locale", "--timeout", "--app", "--id"]
        case .open: valueOptions = ["--workspace", "--request", "--app"]
        case .status: valueOptions = ["--workspace", "--id", "--handoff-id"]
        case .camera:
            valueOptions = ["--workspace", "--id", "--handoff-id", "--take-id", "--output", "--audio",
                            "--review", "--aspect", "--background", "--corner", "--width", "--inset"]
        case .wait: valueOptions = ["--workspace", "--id", "--timeout"]
        }
        var values: [String: String] = [:]
        var flags: Set<String> = []
        var remaining = arguments.dropFirst()
        while let option = remaining.popFirst() {
            if option == "--json" || ((command == .open || command == .record) && option == "--prepare-only") {
                guard flags.insert(option).inserted else { throw UsageError("Duplicate option: \(option)") }
                continue
            }
            guard valueOptions.contains(option) else { throw UsageError("Unknown option: \(option)") }
            guard let value = remaining.popFirst(), !value.isEmpty, !value.hasPrefix("--") else {
                throw UsageError("Missing value for \(option).")
            }
            guard values.updateValue(value, forKey: option) == nil else {
                throw UsageError("Duplicate option: \(option)")
            }
        }
        let workspace = values["--workspace"] ?? (command == .record ? FileManager.default.currentDirectoryPath : nil)
        guard let workspace else { throw UsageError("Missing --workspace.") }
        if command == .record {
            guard (values["--script"] != nil) != (values["--id"] != nil) else {
                throw UsageError("Specify either --script for a new recording or --id to resume one.")
            }
            if values["--id"] != nil && (values["--title"] != nil || values["--locale"] != nil || flags.contains("--prepare-only")) {
                throw UsageError("--title, --locale, and --prepare-only require --script.")
            }
        } else if command == .open {
            guard values["--request"] != nil else { throw UsageError("Missing --request.") }
        } else {
            guard values["--id"] != nil else { throw UsageError("Missing --id.") }
        }
        let seconds = values["--timeout"] ?? (command == .record ? "1800" : "30")
        guard let timeoutSeconds = Double(seconds), timeoutSeconds.isFinite, (0...86_400).contains(timeoutSeconds) else {
            throw UsageError("Specify a timeout between 0 and 86400 seconds.")
        }
        self.values = values
        self.command = command
        self.workspace = URL(fileURLWithPath: workspace, isDirectory: true)
        self.request = values["--request"].map { URL(fileURLWithPath: $0) }
        self.script = values["--script"].map { URL(fileURLWithPath: $0) }
        self.title = values["--title"]
        self.locale = values["--locale"]
        self.app = values["--app"].map { URL(fileURLWithPath: $0, isDirectory: true) }
        self.recordingID = values["--id"]
        self.handoffID = values["--handoff-id"]
        self.prepareOnly = flags.contains("--prepare-only")
        self.timeout = .seconds(timeoutSeconds)
    }
}

private struct Receipt: Encodable {
    let schemaVersion = 1
    let recordingId: String
    let status: SessionPhase
    let sessionRoot: String
    let requestPath: String
    let takes: [RecordingTake]
    let selectedTakeId: String?
    let handoffId: String?
    let manifestPath: String?
    let cameraExportPath: String?
    let mediaPath: String?
    let repairReportPath: String?
    let originalMediaPath: String?
    let editTimelinePath: String?
    let timedTranscriptPath: String?
    let timedTranscriptClock: String?
    let playbackTranscriptPath: String?
    let scriptPath: String?
    let mediaType: String?
    let tracks: [String]?
    let failure: String?
    let timedOut: Bool
}

private struct ErrorReceipt: Encodable {
    let schemaVersion = 1
    let error: String
    let recordingId: String?
    let sessionRoot: String?
    let requestPath: String?
}

private struct LaunchError: LocalizedError {
    let store: SessionStore
    let underlying: any Error

    var errorDescription: String? { underlying.localizedDescription }
}

private func appURL(explicit: URL?) throws -> URL {
    if let explicit { return explicit }

    let executable = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
    let candidate = executable.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    let bundleID = "com.boringvideostudio.narration-recorder"
    if candidate.pathExtension == "app", Bundle(url: candidate)?.bundleIdentifier == bundleID {
        return candidate
    }
    guard let installed = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else {
        throw UsageError("Narration Recorder was not found. Specify its application bundle with --app.")
    }
    return installed
}

private func launch(_ store: SessionStore, app: URL?) throws {
    let launcher = Process()
    launcher.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    launcher.arguments = ["-a", try appURL(explicit: app).path, store.requestURL.path]
    try launcher.run()
    launcher.waitUntilExit()
    guard launcher.terminationStatus == 0 else {
        throw UsageError("The recorder could not be opened. Retry opening the same request.")
    }
}

private func respond(to invocation: Invocation) throws -> Receipt {
    let store: SessionStore
    if let script = invocation.script {
        let title = invocation.title ?? script.deletingPathExtension().lastPathComponent
        let request = RecordingRequest(
            requestId: UUID().uuidString, title: title, mode: .audio,
            text: try RecordingRequest.readText(from: script), locale: invocation.locale
        )
        store = try SessionStore.prepare(request: request, workspace: invocation.workspace)
    } else if let path = invocation.request {
        let request = try JSONDecoder().decode(RecordingRequest.self, from: Data(contentsOf: path))
        store = try SessionStore.prepare(request: request, workspace: invocation.workspace)
    } else if let id = invocation.recordingID {
        store = try SessionStore.open(workspace: invocation.workspace, id: id)
    } else {
        throw UsageError("Missing recording ID.")
    }
    if (invocation.command == .open || invocation.command == .record) && !invocation.prepareOnly {
        let phase = try store.prepareForLaunch()
        if phase != .submitted && phase != .cancelled {
            do {
                try launch(store, app: invocation.app)
            } catch {
                throw LaunchError(store: store, underlying: error)
            }
        }
    }

    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: invocation.timeout)
    let waits = invocation.command == .wait || (invocation.command == .record && !invocation.prepareOnly)
    var state = try store.state()
    while waits, !terminal(state.phase), clock.now < deadline {
        let remaining = clock.now.duration(to: deadline)
        if remaining > .zero {
            let delay = min(remaining, .milliseconds(150)).components
            Thread.sleep(forTimeInterval: Double(delay.seconds) + Double(delay.attoseconds) / 1e18)
        }
        state = try store.state()
    }

    let exported = invocation.command == .camera ? try CameraExport(options: invocation.values).export(from: store) : nil
    let snapshot = try store.snapshot(handoffId: invocation.handoffID)
    state = snapshot.state
    let selection = snapshot.handoff?.selections.first
    return Receipt(
        recordingId: store.id, status: snapshot.handoff == nil ? state.phase : .submitted,
        sessionRoot: store.directory.path, requestPath: store.requestURL.path, takes: state.takes,
        selectedTakeId: selection?.takeId ?? state.selectedTakeId,
        handoffId: snapshot.handoff?.handoffId, manifestPath: snapshot.url?.path,
        cameraExportPath: exported,
        mediaPath: selection.map { store.directory.appendingPathComponent($0.media).path },
        repairReportPath: selection?.repairReport.map { store.directory.appendingPathComponent($0).path },
        originalMediaPath: selection.flatMap { item in
            (item.originalMedia ?? (exported == nil ? nil : item.media)).map { store.directory.appendingPathComponent($0).path }
        },
        editTimelinePath: selection?.editTimeline.map { store.directory.appendingPathComponent($0).path },
        timedTranscriptPath: selection?.timedTranscript.map { store.directory.appendingPathComponent($0).path },
        timedTranscriptClock: selection?.timedTranscriptClock,
        playbackTranscriptPath: selection?.playbackTranscript.map { store.directory.appendingPathComponent($0).path },
        scriptPath: selection.map { store.directory.appendingPathComponent($0.script).path },
        mediaType: selection?.mediaType, tracks: selection?.tracks,
        failure: snapshot.handoff == nil ? state.failure : nil,
        timedOut: waits && !terminal(state.phase) && clock.now >= deadline
    )
}

private func terminal(_ phase: SessionPhase) -> Bool {
    switch phase {
    case .submitted, .failed, .cancelled, .busy: true
    case .opening, .readyToRecord, .recording, .paused, .review: false
    }
}

private func printJSON<T: Encodable>(_ value: T) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    print(String(decoding: try encoder.encode(value), as: UTF8.self))
}

private func describe(_ error: Error) -> String {
    if case DecodingError.dataCorrupted(let context) = error { return context.debugDescription }
    if case DecodingError.keyNotFound(let key, _) = error { return "Missing JSON field \(key.stringValue)." }
    if case DecodingError.typeMismatch(_, let context) = error { return context.debugDescription }
    return error.localizedDescription
}

let arguments = Array(CommandLine.arguments.dropFirst())
if arguments.isEmpty || arguments == ["--help"] || arguments == ["-h"] {
    print(usage)
} else {
    do {
        try printJSON(respond(to: Invocation(arguments)))
    } catch {
        let message = describe(error)
        FileHandle.standardError.write(Data("narration-recorder: \(message)\n".utf8))
        if arguments.first == "record" || arguments.contains("--json") {
            let store = (error as? LaunchError)?.store
            try? printJSON(ErrorReceipt(error: message, recordingId: store?.id, sessionRoot: store?.directory.path, requestPath: store?.requestURL.path))
        }
        exit(1)
    }
}
