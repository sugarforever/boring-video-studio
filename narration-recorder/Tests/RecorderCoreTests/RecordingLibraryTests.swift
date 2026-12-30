import Foundation
import XCTest
@testable import RecorderCore

final class RecordingLibraryTests: XCTestCase {
    func testLibraryListsCompletedSessionsAcrossFoldersByRecordingTime() throws {
        let root = try makeFolder()
        let other = try makeFolder()
        let early = Date(timeIntervalSince1970: 1_700_000_000)
        let late = early.addingTimeInterval(60)
        let audio = try session("same-id", title: "较早录音", mode: .audio, in: root)
        try save("wav", script: "录制时写的稿。", at: early, in: audio)
        let video = try session("same-id", title: "较晚录像", mode: .video, in: other)
        try save("mov", script: "录像那一版。", at: late, in: video)
        _ = try session("draft", title: "未录稿件", mode: .audio, in: root)

        let library = RecordingLibrary.scan(workspaces: [root, root, other])
        XCTAssertEqual(library.projects.map(\.title), ["较晚录像", "较早录音"])
        XCTAssertNotEqual(library.projects.first?.id, library.projects.last?.id)
        XCTAssertEqual(library.projects.first?.recordedAt, late)
        XCTAssertEqual(library.projects.last?.takes.first?.mediaURL?.pathExtension, "wav")
        XCTAssertEqual(library.projects.first?.takes.first?.mediaURL?.pathExtension, "mov")
        XCTAssertEqual(try library.projects.first?.takes.first?.scriptText(), "录像那一版。")
        XCTAssertEqual(library.projects.first?.originalScript, "原稿。")
    }

    func testLegacySessionsUseFileDateAndRemainListedWithMissingMedia() throws {
        let root = try makeFolder()
        let recorded = Date(timeIntervalSince1970: 1_700_000_060)
        let store = try session("old-id", title: "旧录音", mode: .audio, in: root)
        try save("one", script: "旧稿。", at: recorded, in: store)
        let stateURL = store.directory.appendingPathComponent("state.json")
        var state = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: stateURL)) as? [String: Any])
        var takes = try XCTUnwrap(state["takes"] as? [[String: Any]])
        takes[0].removeValue(forKey: "recordedAt")
        state["takes"] = takes
        try JSONSerialization.data(withJSONObject: state).write(to: stateURL)
        let media = store.directory.appendingPathComponent("takes/one/original.wav")
        try FileManager.default.setAttributes([.creationDate: recorded, .modificationDate: recorded], ofItemAtPath: media.path)

        let firstResult = RecordingLibrary.scan(workspaces: [root])
        XCTAssertEqual(firstResult.projects.first?.recordedAt, recorded)

        try FileManager.default.removeItem(at: media)
        let secondResult = RecordingLibrary.scan(workspaces: [root])
        XCTAssertEqual(secondResult.projects.first?.title, "旧录音")
        XCTAssertNil(secondResult.projects.first?.takes.first?.mediaURL)
        XCTAssertEqual(try secondResult.projects.first?.takes.first?.scriptText(), "旧稿。")
    }

    func testScanSkipsBrokenSessionsReportsMissingFoldersAndDoesNotCreateStorage() throws {
        let root = try makeFolder()
        let empty = try makeFolder()
        let missing = root.appendingPathComponent("missing", isDirectory: true)
        let good = try session("valid-id", title: "可查看", mode: .audio, in: root)
        try save("take", script: "内容。", at: .now, in: good)
        let broken = try session("broken-id", title: "损坏", mode: .audio, in: root)
        try Data("invalid".utf8).write(to: broken.directory.appendingPathComponent("state.json"))

        let result = RecordingLibrary.scan(workspaces: [root, empty, missing])
        XCTAssertEqual(result.projects.map(\.title), ["可查看"])
        XCTAssertEqual(result.unreadableWorkspaces, [missing])
        XCTAssertEqual(result.unreadableRecordings, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: empty.appendingPathComponent("narration").path))
    }

    private func makeFolder() throws -> URL {
        let workspace = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: workspace, withIntermediateDirectories: false)
        addTeardownBlock { try FileManager.default.removeItem(at: workspace) }
        return workspace
    }

    private func session(_ id: String, title: String, mode: RecordingMode, in root: URL) throws -> SessionStore {
        try SessionStore.prepare(request: RecordingRequest(requestId: id, title: title, mode: mode, text: "原稿。"), workspace: root)
    }

    private func save(_ id: String, script: String, at date: Date, in store: SessionStore) throws {
        let media = try store.makeTakeURL(id: id, mode: store.request.mode)
        try Data([1]).write(to: media)
        try store.completeTake(id: id, mode: store.request.mode, durationMs: 200, script: script, recordedAt: date)
    }
}
