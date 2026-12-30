import Foundation

public struct LibraryTake: Identifiable, Sendable {
    public let id: String
    public let number: Int
    public let mode: RecordingMode
    public let durationMs: Int
    public let recordedAt: Date?
    public let mediaURL: URL?
    public let editedMediaURL: URL?
    public let editedDurationMs: Int?
    public let timelineURL: URL?
    let scriptURL: URL?

    public func scriptText() throws -> String {
        guard let scriptURL else { throw RecorderError.notFound("script.txt") }
        return try String(contentsOf: scriptURL, encoding: .utf8)
    }
}

public struct RecordedProject: Identifiable, Sendable {
    public let id: URL
    public let workspace: URL
    public let title: String
    public let recordedAt: Date?
    public let originalScript: String
    public let takes: [LibraryTake]
    public let selectedTakeID: String?
}

public struct RecordingLibrary: Sendable {
    public let projects: [RecordedProject]
    public let unreadableWorkspaces: [URL]
    public let unreadableRecordings: Int

    public static func scan(workspaces: [URL]) -> RecordingLibrary {
        var projects: [RecordedProject] = []
        var unreadableWorkspaces: [URL] = []
        var unreadableRecordings = 0
        var seen: Set<String> = []
        for folder in workspaces {
            let workspace = folder.standardizedFileURL.resolvingSymlinksInPath()
            guard seen.insert(workspace.path).inserted else { continue }
            do {
                for id in try SessionStore.recordedSessionIDs(in: workspace) {
                    do {
                        let store = try SessionStore.open(workspace: workspace, id: id)
                        if let project = try store.libraryProject() { projects.append(project) }
                    } catch { unreadableRecordings += 1 }
                }
            } catch { unreadableWorkspaces.append(folder) }
        }
        projects.sort {
            let first = $0.recordedAt ?? .distantPast
            let second = $1.recordedAt ?? .distantPast
            if first != second { return first > second }
            return $0.id.path < $1.id.path
        }
        return RecordingLibrary(
            projects: projects, unreadableWorkspaces: unreadableWorkspaces, unreadableRecordings: unreadableRecordings
        )
    }
}
