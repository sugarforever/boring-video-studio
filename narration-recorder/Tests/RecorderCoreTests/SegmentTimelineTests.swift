import AVFoundation
import XCTest
@testable import RecorderCore

@MainActor
final class SegmentTimelineTests: XCTestCase {
    func testRestartCutsOnlyAfterReplacementFinishesAndKeepsAdLib() {
        var progress = PromptProgress(script: "Today we are testing the recorder.\n\nNext we will check the output.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are", at: 100, progress: &progress, planner: &planner)
        say("Today we are testing the recorder.", at: 1200, progress: &progress, planner: &planner)
        say("Next we will inspect the output.", at: 3000, progress: &progress, planner: &planner)
        let timeline = planner.finish(durationMs: 6000)
        XCTAssertEqual(timeline.segments.map(\.completed), [true, true])
        XCTAssertEqual(timeline.segments.map(\.retakes), [1, 0])
        XCTAssertEqual(timeline.retained, [.init(startMs: 0, endMs: 100), .init(startMs: 1120, endMs: 6000)])
        XCTAssertEqual(timeline.appliedCutCount, 1)
        XCTAssertEqual(progress.states[1].changes.first?.spoken, "inspect")
    }

    func testEarlierCompleteParagraphCanBeRepeatedImmediately() {
        var progress = PromptProgress(script: "Today we are testing the recorder. We appreciate your help.\n\nTomorrow we'll share a recap.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are testing the recorder. We appreciate your help.", at: 100, progress: &progress, planner: &planner)
        say("Today we are testing the recorder.", at: 2500, progress: &progress, planner: &planner)
        XCTAssertTrue(planner.timeline.proposedCuts.isEmpty)
        say("We appreciate your help.", at: 3800, progress: &progress, planner: &planner)
        XCTAssertEqual(planner.finish(durationMs: 5600).retained,
                       [.init(startMs: 0, endMs: 100), .init(startMs: 2420, endMs: 5600)])
    }

    func testUnfinishedReplacementOrUnverifiedTimingKeepsOriginal() {
        var progress = PromptProgress(script: "Today we are testing the recorder.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are", at: 100, progress: &progress, planner: &planner)
        say("Today we are", at: 1200, progress: &progress, planner: &planner)
        XCTAssertEqual(planner.finish(durationMs: 5000).appliedCutCount, 0)
        say("testing the recorder.", at: 2400, progress: &progress, planner: &planner)
        planner.invalidateTiming()
        XCTAssertEqual(planner.finish(durationMs: 5000).retained, [.init(startMs: 0, endMs: 5000)])
    }

    func testWaveExportStitchesSamplesAndLeavesOriginalUntouched() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let original = folder.appendingPathComponent("original.wav")
        let output = folder.appendingPathComponent("edited.wav")
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1))
        let writer = try AVAudioFile(forWriting: original, settings: format.settings)
        let input = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 32_000))
        input.frameLength = 32_000
        let inputSamples = try XCTUnwrap(input.floatChannelData).pointee
        for frame in 0..<32_000 {
            inputSamples[frame] = frame < 1600 ? 0.125 : frame < 17_920 ? 0.25 : 0.5
        }
        try writer.write(from: input)
        writer.close()
        let originalData = try Data(contentsOf: original)

        var progress = PromptProgress(script: "Today we are testing the recorder.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are", at: 100, progress: &progress, planner: &planner)
        say("Today we are testing the recorder.", at: 1200, progress: &progress, planner: &planner)
        let duration = try await EditedMedia.export(
            original: original, output: output, mode: .audio, timeline: planner.finish(durationMs: 2000)
        )
        XCTAssertEqual(duration, 980)
        let file = try AVAudioFile(forReading: output)
        XCTAssertEqual(file.length, 15_680)
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 15_680))
        try file.read(into: buffer)
        let samples = try XCTUnwrap(buffer.floatChannelData).pointee
        XCTAssertEqual(samples[1599], 0.125, accuracy: 0.0001)
        XCTAssertEqual(samples[1600], 0.5, accuracy: 0.0001)
        XCTAssertEqual(try Data(contentsOf: original), originalData)
    }

    private func say(_ text: String, at start: Int, progress: inout PromptProgress, planner: inout SegmentTimeline.Planner) {
        let timing = text.components(separatedBy: " ").enumerated().map { index, word in
            let time = start + index * 100
            return PromptProgress.TimedText(text: index == 0 ? word : " " + word, span: .init(startMs: time, endMs: time + 100))
        }
        progress.receive(text, isFinal: true, timing: timing)
        _ = planner.consume(progress.events)
    }
}
