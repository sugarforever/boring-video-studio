import Foundation
import XCTest
@testable import RecorderCore

final class SessionTests: XCTestCase {
    func testSubtitleRequestsKeepCueTextAndRejectUnsupportedLayouts() throws {
        let json = """
        {
          "schemaVersion": 1,
          "requestId": "id",
          "title": "Sample",
          "mode": "video",
          "layout": "whole",
          "input": {
            "format": "vtt",
            "text": "WEBVTT\\n\\nNOTE comment\\nremove this\\n\\nfirst\\n00:00:00.000 --> 00:00:01.000 align:start\\n<i>第一句。</i>\\n\\n00:00:02.000 --> 00:00:03.000\\n第二句。",
            "locale": "zh-CN"
          }
        }
        """
        let decoder = JSONDecoder()
        let request = try decoder.decode(RecordingRequest.self, from: Data(json.utf8))
        XCTAssertEqual(request.text, "第一句。\n\n第二句。")
        XCTAssertEqual(request.mode, .video)

        let cards = json.replacingOccurrences(of: "whole", with: "cards")
        XCTAssertThrowsError(try decoder.decode(RecordingRequest.self, from: Data(cards.utf8)))
    }

    func testFormatParsersPreserveSpokenText() throws {
        XCTAssertEqual(try RecordingRequest.normalizedText("  两句。\r\n\r\n继续。  ", format: .plainText), "两句。\n\n继续。")
        XCTAssertEqual(try RecordingRequest.normalizedText("# 标题\n\n**口播** [文字](https://example.com)。", format: .markdown), "标题\n\n口播 文字。")
        XCTAssertEqual(try RecordingRequest.normalizedText("1\n00:00:00,000 --> 00:00:01,000\n开始。\n\n2\n00:00:01,000 --> 00:00:02,000\n结束。", format: .srt), "开始。\n\n结束。")
        XCTAssertThrowsError(try RecordingRequest.normalizedText("WEBVTT\n\nNOTE text only.", format: .vtt))
    }

    func testIdenticalRequestReusesSessionAndChangedRequestConflicts() throws {
        let workspace = try makeWorkspace()
        let request = makeRequest(text: "录制内容。")
        let first = try SessionStore.prepare(request: request, workspace: workspace)
        try first.setPhase(.readyToRecord)

        let repeated = try SessionStore.prepare(request: makeRequest(text: "  录制内容。\n"), workspace: workspace)
        XCTAssertEqual(repeated.id, first.id)
        XCTAssertEqual(try repeated.state().phase, .readyToRecord)
        XCTAssertEqual(try SessionStore.open(workspace: workspace, id: first.id).request.text, "录制内容。")
        XCTAssertThrowsError(try SessionStore.prepare(request: makeRequest(text: "不同内容。"), workspace: workspace))
    }

    func testSubmissionSnapshotsSelectedTakeAndRecoversAfterStatusWriteIsLost() throws {
        let workspace = try makeWorkspace()
        let store = try SessionStore.prepare(request: makeRequest(), workspace: workspace)
        try completeTake("first", script: "第一遍", in: store)
        try completeTake("second", script: "第二遍", in: store)
        try store.selectTake(id: "first")
        let stateFile = store.directory.appendingPathComponent("state.json")
        let preSubmit = try Data(contentsOf: stateFile)
        let manifestURL = try store.submit()
        var interrupted = try JSONDecoder().decode(SessionState.self, from: preSubmit)
        interrupted.pendingHandoffId = manifestURL.deletingPathExtension().lastPathComponent
        try JSONEncoder().encode(interrupted).write(to: stateFile, options: .atomic)

        let reopened = try SessionStore(requestURL: store.requestURL)
        XCTAssertEqual(try reopened.state().phase, .submitted)
        XCTAssertEqual(try reopened.submit(), manifestURL)

        let firstManifest = try JSONDecoder().decode(HandoffManifest.self, from: Data(contentsOf: manifestURL))
        XCTAssertEqual(firstManifest.selections.map(\.takeId), ["first"])
        XCTAssertEqual(firstManifest.selections.map(\.tracks), [["audio"]])
        XCTAssertEqual(try String(contentsOf: store.directory.appendingPathComponent(firstManifest.selections[0].script), encoding: .utf8), "第一遍")

        try reopened.selectTake(id: "second")
        let secondURL = try reopened.submit()
        XCTAssertNotEqual(secondURL, manifestURL)
        XCTAssertEqual(try reopened.snapshot(handoffId: firstManifest.handoffId).handoff?.selections.map(\.takeId), ["first"])
        XCTAssertEqual(try JSONDecoder().decode(HandoffManifest.self, from: Data(contentsOf: manifestURL)).selections.map(\.takeId), ["first"])
        XCTAssertEqual(try JSONDecoder().decode(HandoffManifest.self, from: Data(contentsOf: secondURL)).selections.map(\.takeId), ["second"])
    }

    func testUnsafePathsAndMissingTakesAreRejected() throws {
        let workspace = try makeWorkspace()
        let store = try SessionStore.prepare(request: makeRequest(), workspace: workspace)
        XCTAssertThrowsError(try store.makeTakeURL(id: "../outside", mode: .audio))
        XCTAssertThrowsError(try store.submit())

        let media = try store.makeTakeURL(id: "missing", mode: .audio)
        XCTAssertThrowsError(try store.completeTake(id: "missing", mode: .audio, durationMs: 200, script: "稿"))
        try Data().write(to: media)
        XCTAssertThrowsError(try store.completeTake(id: "missing", mode: .audio, durationMs: 200, script: "稿"))
        XCTAssertThrowsError(try store.makeTakeURL(id: "missing", mode: .audio))

        let recordings = workspace.appendingPathComponent("narration/recordings")
        let outsideWorkspace = try makeWorkspace()
        try FileManager.default.createSymbolicLink(at: recordings.appendingPathComponent("escape"), withDestinationURL: outsideWorkspace)
        XCTAssertThrowsError(try SessionStore.open(workspace: workspace, id: "escape"))
    }

    func testOneProjectHandsOffEachTakeWithItsActualTracks() throws {
        let workspace = try makeWorkspace()
        let request = RecordingRequest(requestId: "mixed", title: "测试", mode: .video, text: "同一份稿。")
        let store = try SessionStore.prepare(request: request, workspace: workspace)
        try completeTake("voice", script: request.text, in: store)
        let movie = try store.makeTakeURL(id: "camera", mode: .video)
        try Data([1, 2, 3]).write(to: movie)
        try store.completeTake(id: "camera", mode: .video, durationMs: 200, script: request.text)

        _ = try store.submit()
        XCTAssertEqual(try store.snapshot().handoff?.selections.first?.tracks, ["audio", "video"])
        try store.selectTake(id: "voice")
        _ = try store.submit()
        XCTAssertEqual(try store.snapshot().handoff?.selections.first?.tracks, ["audio"])
        let takes = RecordingLibrary.scan(workspaces: [workspace]).projects.first?.takes
        XCTAssertEqual(takes?.compactMap { $0.mediaURL?.pathExtension }, ["wav", "mov"])
    }

    func testLaunchRetryClearsOnlyStaleTerminalStates() throws {
        let store = try SessionStore.prepare(request: makeRequest(), workspace: makeWorkspace())
        for phase in [SessionPhase.busy, .failed] {
            try store.setPhase(phase, failure: "Previous attempt")
            XCTAssertEqual(try store.prepareForLaunch(), .opening)
            XCTAssertNil(try store.state().failure)
        }
        for phase in [SessionPhase.recording, .paused, .cancelled] {
            try store.setPhase(phase)
            XCTAssertEqual(try store.prepareForLaunch(), phase)
        }
    }

    func testUnverifiedTimingDoesNotPublishOriginalClock() throws {
        let store = try SessionStore.prepare(request: makeRequest(), workspace: makeWorkspace())
        try completeTake("first", script: "Speech", in: store)
        let folder = store.directory.appendingPathComponent("takes/first")
        let edited = folder.appendingPathComponent("edited-test.wav")
        try Data([4, 5]).write(to: edited)
        var planner = SegmentTimeline.Planner(cues: PromptProgress(script: "Speech").cues)
        planner.invalidateTiming()
        try JSONEncoder().encode(planner.finish(durationMs: 125)).write(to: folder.appendingPathComponent("segment-timeline.json"))
        try Data("Speech".utf8).write(to: folder.appendingPathComponent("transcript.jsonl"))
        try store.publishEditedTake(id: "first", file: edited, durationMs: 120, cutCount: 0)
        _ = try store.submit(useEdited: true)
        let item = try XCTUnwrap(store.snapshot().handoff?.selections.first)
        XCTAssertNil(item.timedTranscriptClock)
        XCTAssertNil(item.timedTranscript)
        XCTAssertNil(item.playbackTranscript)
        XCTAssertEqual(item.media, "takes/first/edited-test.wav")
    }

    func testEditedHandoffIncludesOriginalAndTimeline() throws {
        let workspace = try makeWorkspace()
        let store = try SessionStore.prepare(request: makeRequest(), workspace: workspace)
        try completeTake("first", script: "第一遍", in: store)
        let original = try XCTUnwrap(try store.state().takes.first)
        let folder = store.directory.appendingPathComponent(original.media).deletingLastPathComponent()
        let edited = folder.appendingPathComponent("edited-test.wav")
        try Data([4, 5]).write(to: edited)
        var planner = SegmentTimeline.Planner(cues: PromptProgress(script: "第一遍").cues)
        try JSONEncoder().encode(planner.finish(durationMs: 125)).write(to: folder.appendingPathComponent("segment-timeline.json"))
        try Data([2]).write(to: folder.appendingPathComponent("transcript.jsonl"))
        try store.publishEditedTake(id: original.id, file: edited, durationMs: 125, cutCount: 1)
        let manifestURL = try store.submit(useEdited: true)

        let reopened = try SessionStore(requestURL: store.requestURL)
        let delivered = try XCTUnwrap(try reopened.snapshot().handoff?.selections.first)
        XCTAssertEqual(delivered.media, "takes/first/edited-test.wav")
        XCTAssertEqual(delivered.originalMedia, original.media)
        XCTAssertEqual(delivered.editTimeline, "takes/first/segment-timeline.json")
        XCTAssertEqual(delivered.timedTranscript, "takes/first/transcript.jsonl")
        XCTAssertEqual(delivered.durationMs, 125)
        XCTAssertEqual(try reopened.submit(), manifestURL)
        let library = try XCTUnwrap(RecordingLibrary.scan(workspaces: [workspace]).projects.first?.takes.first)
        XCTAssertEqual(library.editedMediaURL, edited)
        XCTAssertEqual(library.editedDurationMs, 125)
    }

    func testSourceAnalysisHandoffUsesTheSelectedSidecars() throws {
        let workspace = try makeWorkspace()
        let store = try SessionStore.prepare(request: makeRequest(), workspace: workspace)
        try completeTake("first", script: "Script", in: store)
        let original = try XCTUnwrap(try store.state().takes.first)
        let folder = store.directory.appendingPathComponent(original.media).deletingLastPathComponent()
        let edited = folder.appendingPathComponent("edited-test.wav")
        var planner = SegmentTimeline.Planner(cues: PromptProgress(script: "Script").cues)
        try JSONEncoder().encode(planner.finish(durationMs: 125)).write(to: folder.appendingPathComponent("source-timeline.json"))
        for file in [edited, folder.appendingPathComponent("source-transcript.jsonl")] {
            try Data([1]).write(to: file)
        }
        try store.publishEditedTake(id: original.id, file: edited, durationMs: 125, cutCount: 1, analysis: .source)
        _ = try store.submit(useEdited: true)

        let reopened = try SessionStore(requestURL: store.requestURL)
        let selection = try XCTUnwrap(try reopened.snapshot().handoff?.selections.first)
        XCTAssertEqual(selection.editTimeline, "takes/first/source-timeline.json")
        XCTAssertEqual(selection.timedTranscript, "takes/first/source-transcript.jsonl")
    }

    func testCaptionWriteFailureStillHandsOffEditAndOriginalClock() throws {
        let store = try SessionStore.prepare(request: makeRequest(), workspace: makeWorkspace())
        try completeTake("first", script: "Speech", in: store)
        let folder = store.directory.appendingPathComponent("takes/first")
        let edited = folder.appendingPathComponent("edited-test.wav")
        try Data([4, 5]).write(to: edited)
        var planner = SegmentTimeline.Planner(cues: PromptProgress(script: "Speech").cues)
        let timeline = planner.finish(durationMs: 125)
        try JSONEncoder().encode(timeline).write(to: folder.appendingPathComponent("segment-timeline.json"))
        let source = Data(#"{"text":"Speech","timing":[{"text":"Speech","span":{"startMs":5,"endMs":125}}]}"#.utf8)
        try source.write(to: folder.appendingPathComponent("transcript.jsonl"))
        try FileManager.default.createDirectory(at: folder.appendingPathComponent("playback-transcript.jsonl"),
                                                withIntermediateDirectories: false)
        try store.publishEditedTake(id: "first", file: edited, durationMs: 120, cutCount: 0)
        _ = try store.submit(useEdited: true)
        let selection = try XCTUnwrap(try store.snapshot().handoff?.selections.first)
        XCTAssertEqual(selection.media, "takes/first/edited-test.wav")
        XCTAssertEqual(selection.timedTranscript, "takes/first/transcript.jsonl")
        XCTAssertEqual(selection.timedTranscriptClock, "original")
        XCTAssertNil(selection.playbackTranscript)
    }

    func testEditedHandoffHasIndependentPlaybackTranscriptAndOriginalClock() throws {
        let store = try SessionStore.prepare(request: makeRequest(), workspace: makeWorkspace())
        try completeTake("first", script: "第一遍", in: store)
        let folder = store.directory.appendingPathComponent("takes/first")
        let edited = folder.appendingPathComponent("edited-test.wav")
        try Data([4, 5]).write(to: edited)
        var planner = SegmentTimeline.Planner(cues: PromptProgress(script: "第一遍").cues)
        let timeline = planner.finish(durationMs: 125)
        try JSONEncoder().encode(timeline).write(to: folder.appendingPathComponent("segment-timeline.json"))
        let source = Data(#"{"text":"第一遍","timing":[{"text":"第一遍","span":{"startMs":5,"endMs":125}}]}"#.utf8)
        try source.write(to: folder.appendingPathComponent("transcript.jsonl"))
        try store.publishEditedTake(id: "first", file: edited, durationMs: 120, cutCount: 0)
        _ = try store.submit(useEdited: true)
        let reopened = try SessionStore(requestURL: store.requestURL)
        let selection = try XCTUnwrap(try reopened.snapshot().handoff?.selections.first)
        XCTAssertEqual(selection.timedTranscriptClock, "original")
        XCTAssertEqual(selection.playbackTranscript, "takes/first/playback-transcript.jsonl")
        let mapped = try Data(contentsOf: folder.appendingPathComponent("playback-transcript.jsonl"))
        struct Packet: Decodable {
            let text: String
            let timing: [PromptProgress.TimedText]
        }
        let packet = try JSONDecoder().decode(Packet.self, from: mapped)
        XCTAssertEqual(packet.text, "第一遍")
        XCTAssertEqual(packet.timing.map(\.text), ["第一遍"])
        XCTAssertEqual(packet.timing.compactMap(\.span), [.init(startMs: 5, endMs: 120)])
        XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent("transcript.jsonl")), source)

        let receipt = try XCTUnwrap(reopened.snapshot().url)
        let bytes = try Data(contentsOf: receipt)
        try FileManager.default.removeItem(at: folder.appendingPathComponent("playback-transcript.jsonl"))
        let partial = try XCTUnwrap(reopened.snapshot().handoff?.selections.first)
        XCTAssertNil(partial.playbackTranscript)
        XCTAssertEqual(partial.timedTranscriptClock, "original")
        try FileManager.default.removeItem(at: folder.appendingPathComponent("transcript.jsonl"))
        let mediaOnly = try XCTUnwrap(reopened.snapshot().handoff?.selections.first)
        XCTAssertNil(mediaOnly.timedTranscript)
        XCTAssertNil(mediaOnly.timedTranscriptClock)
        XCTAssertEqual(mediaOnly.media, selection.media)
        XCTAssertEqual(try Data(contentsOf: receipt), bytes)
        XCTAssertEqual(try reopened.prepareForLaunch(), .submitted)
    }

    func testMaterialRemovedAfterSubmissionIsReportedAsFailed() throws {
        let workspace = try makeWorkspace()
        let store = try SessionStore.prepare(request: makeRequest(), workspace: workspace)
        try completeTake("first", script: "第一遍", in: store)
        let manifest = try store.submit()
        let take = try XCTUnwrap(try store.state().takes.first)
        try FileManager.default.removeItem(at: store.directory.appendingPathComponent(take.media))
        XCTAssertEqual(try store.state().phase, .failed)
        XCTAssertNil(try store.state().manifestPath)
        XCTAssertThrowsError(try store.submit())
        XCTAssertTrue(FileManager.default.fileExists(atPath: manifest.path))
    }

    func testDeletingATakeMovesOnlyItsFolderAndKeepsTakeNumbers() throws {
        let workspace = try makeWorkspace()
        let store = try SessionStore.prepare(request: makeRequest(), workspace: workspace)
        try completeTake("first", script: "第一遍", in: store)
        try completeTake("second", script: "第二遍", in: store)
        let recycled = workspace.appendingPathComponent("recycled")
        try store.deleteTake(id: "second") { folder in
            try FileManager.default.moveItem(at: folder, to: recycled)
        }
        let state = try store.state()
        XCTAssertEqual(state.selectedTakeId, "first")
        XCTAssertTrue(FileManager.default.fileExists(atPath: recycled.appendingPathComponent("original.wav").path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: recycled.appendingPathComponent("script.txt").path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.directory.appendingPathComponent("takes/first/original.wav").path))
        try completeTake("third", script: "第三遍", in: store)
        XCTAssertEqual(try store.state().takes.map(\.number), [1, 3])
        XCTAssertEqual(try store.libraryProject()?.takes.map(\.number), [1, 3])
    }

    func testDeletingATakeRestoresSelectionWhenRecycleFailsAndProtectsHandedOffAssets() throws {
        let store = try SessionStore.prepare(request: makeRequest(), workspace: makeWorkspace())
        try completeTake("first", script: "第一遍", in: store)
        let first = try store.submit()
        try completeTake("second", script: "第二遍", in: store)
        XCTAssertThrowsError(try store.deleteTake(id: "first") { _ in XCTFail("Should not recycle delivered media") })
        XCTAssertTrue(FileManager.default.fileExists(atPath: first.path))
        XCTAssertThrowsError(try store.deleteTake(id: "second") { _ in throw CocoaError(.fileWriteNoPermission) })
        XCTAssertEqual(try store.state().takes.map(\.id), ["first", "second"])
        XCTAssertEqual(try store.state().selectedTakeId, "second")
    }

    func testInterruptedCaptureCanResumeBeforeOrAfterMediaRename() throws {
        for alreadyMoved in [false, true] {
            let store = try SessionStore.prepare(request: makeRequest(), workspace: makeWorkspace())
            let original = try store.makeTakeURL(id: "interrupted", mode: .audio)
            let folder = original.deletingLastPathComponent()
            let capture = folder.appendingPathComponent("capture-test.wav")
            try Data([1, 2, 3]).write(to: capture)
            do {
                let (_, lease) = try store.beginFinalization(
                    id: "interrupted", capture: capture, mode: .audio, durationMs: 300, script: "新版稿件", hasSourceTiming: true
                )
                try withExtendedLifetime(lease) {
                    XCTAssertNil(try store.resumeEdit(id: "interrupted"))
                    if alreadyMoved { try FileManager.default.moveItem(at: capture, to: original) }
                }
            }
            let reopened = try SessionStore(requestURL: store.requestURL)
            XCTAssertEqual(try reopened.pendingEditIDs(), ["interrupted"])
            do {
                var (job, lease) = try XCTUnwrap(try reopened.resumeEdit(id: "interrupted"))
                defer { withExtendedLifetime(lease) {} }
                XCTAssertEqual(try reopened.finalizeOriginal(job), original)
                XCTAssertEqual(try reopened.finalizeOriginal(job), original)
                XCTAssertThrowsError(try reopened.deleteTake(id: job.id) { _ in XCTFail("Editing take was deleted") })
                XCTAssertEqual(try reopened.state().takes.map(\.id), ["interrupted"])
                XCTAssertEqual(try String(contentsOf: folder.appendingPathComponent("script.txt"), encoding: .utf8), "新版稿件")
                job.stage = .failed
                job.analysis = .live
                try reopened.checkpoint(job)
            }
            let (pending, lease) = try XCTUnwrap(try store.resumeEdit(id: "interrupted"))
            defer { withExtendedLifetime(lease) {} }
            XCTAssertEqual(pending.stage, .failed)
            XCTAssertEqual(pending.analysis, .live)
            let edited = folder.appendingPathComponent("edited-test.wav")
            try Data([2, 3]).write(to: edited)
            XCTAssertThrowsError(try store.publishEditedTake(id: pending.id, file: edited, durationMs: 200, cutCount: 1))
            XCTAssertEqual(try store.pendingEditIDs(), ["interrupted"])
            try Data([4]).write(to: folder.appendingPathComponent("segment-timeline.json"))
            try store.publishEditedTake(id: pending.id, file: edited, durationMs: 200, cutCount: 1)
            XCTAssertTrue(try store.pendingEditIDs().isEmpty)
            XCTAssertEqual(try Data(contentsOf: original), Data([1, 2, 3]))
        }
    }

    func testOriginalDeliveryStaysBoundToSelectedTakeEvenAfterEditFinishes() throws {
        let store = try SessionStore.prepare(request: makeRequest(), workspace: makeWorkspace())
        try completeTake("first", script: "First", in: store)
        try completeTake("second", script: "Second", in: store)
        XCTAssertThrowsError(try store.submit(useEdited: false, expectedTakeID: "first"))
        XCTAssertThrowsError(try store.submit(useEdited: true, expectedTakeID: "second"))
        let folder = store.directory.appendingPathComponent("takes/second")
        let edited = folder.appendingPathComponent("edited-test.wav")
        try Data([2, 3]).write(to: edited)
        try Data([4]).write(to: folder.appendingPathComponent("segment-timeline.json"))
        try store.publishEditedTake(id: "second", file: edited, durationMs: 100, cutCount: 1)
        _ = try store.submit(useEdited: false, expectedTakeID: "second")
        let selection = try XCTUnwrap(try store.snapshot().handoff?.selections.first)
        XCTAssertEqual(selection.media, "takes/second/original.wav")
        XCTAssertNil(selection.originalMedia)
        XCTAssertEqual(selection.durationMs, 200)
        XCTAssertTrue(try store.pendingEditIDs().isEmpty)
    }

    private func makeWorkspace() throws -> URL {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("Recorder tests 口播 \(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        addTeardownBlock { try FileManager.default.removeItem(at: directory) }
        return directory
    }

    private func makeRequest(text: String = "测试稿件。") -> RecordingRequest {
        RecordingRequest(requestId: "sample-id", title: "测试", mode: .audio, text: text)
    }

    private func completeTake(_ id: String, script: String, in store: SessionStore) throws {
        let media = try store.makeTakeURL(id: id, mode: .audio)
        try Data([1, 2, 3]).write(to: media)
        try store.completeTake(id: id, mode: .audio, durationMs: 200, script: script)
    }
}
