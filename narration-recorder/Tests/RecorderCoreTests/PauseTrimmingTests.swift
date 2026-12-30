import XCTest
@testable import RecorderCore

final class PauseTrimmingTests: XCTestCase {
    func testKeepsHeadTailAndNaturalInteriorPauses() {
        let kept = [span(0, 10_000)]
        let quiet = [span(0, 1500), span(2200, 2750), span(3600, 5400), span(7500, 10_000)]
        let result = PauseTrimming.trim(kept, quiet: quiet, speech: [])
        XCTAssertEqual(result.removed, [span(0, 1320), span(3860, 5140), span(7760, 10_000)])
        XCTAssertEqual(result.kept, [span(1320, 3860), span(5140, 7760)])
    }

    func testTrimsAcrossAQuietRetakeJoinInPlaybackOrder() {
        let kept = [span(3000, 5000), span(1000, 2500)]
        let quiet = [span(1000, 1500), span(4500, 5000)]
        let result = PauseTrimming.trim(kept, quiet: quiet, speech: [])
        XCTAssertEqual(result.removed, [span(4760, 5000), span(1000, 1240)])
        XCTAssertEqual(result.kept, [span(3000, 4760), span(1240, 2500)])
    }

    func testBridgesBriefEdgeNoiseOnlyOutsideTimedSpeech() {
        let kept = [span(0, 5500)]
        let quiet = [span(0, 400), span(480, 1200), span(4200, 4500), span(4590, 5500)]
        let result = PauseTrimming.trim(kept, quiet: quiet, speech: [span(1250, 4140)])
        XCTAssertEqual(result.removed, [span(0, 1020), span(4460, 5500)])

        let noSpeech = PauseTrimming.trim(kept, quiet: quiet, speech: [])
        XCTAssertEqual(noSpeech.removed, [span(4850, 5500)])

        let edgeWord = PauseTrimming.trim(kept, quiet: quiet, speech: [span(420, 470), span(1250, 4140)])
        XCTAssertEqual(edgeWord.removed, [span(4460, 5500)])
    }

    func testLeavesAQuietRecordingIntact() {
        let kept = [span(0, 3000)]
        let result = PauseTrimming.trim(kept, quiet: kept, speech: [])
        XCTAssertEqual(result.kept, kept)
        XCTAssertTrue(result.removed.isEmpty)
    }

    func testCadenceChangesDuringOneTakeAndPreservesExpressiveBreath() {
        let quiet = [
            span(500, 700), span(1000, 1200), span(1500, 1700), span(2200, 4200),
            span(20_000, 20_600), span(21_000, 21_600), span(22_000, 22_600),
            span(23_000, 24_100), span(25_000, 27_000)
        ]
        let result = PauseTrimming.trim([span(0, 30_000)], quiet: quiet, speech: [])
        XCTAssertEqual(result.removed, [span(2400, 4000), span(25_400, 26_600)])
    }

    func testSlowerSpeechLeavesMoreRoomEvenWithFewBreaths() {
        func cut(_ length: Int) -> [PromptProgress.CaptureSpan] {
            let speech = [0, 1000, 2000].map { span($0, $0 + length) }
            return PauseTrimming.trim([span(0, 20_000)], quiet: [span(3000, 18_000)], speech: speech).removed
        }
        XCTAssertEqual(cut(200), [span(3210, 17_790)])
        XCTAssertEqual(cut(800), [span(3360, 17_640)])
    }

    func testQuietDetectorCannotCutThroughTimedWordsAtEdgesOrInside() {
        let result = PauseTrimming.trim(
            [span(0, 10_000)], quiet: [span(0, 1400), span(2000, 5000), span(8500, 10_000)],
            speech: [span(840, 1300), span(3300, 4000), span(8600, 9000)]
        )
        XCTAssertEqual(result.removed, [span(0, 660), span(2275, 3025), span(4275, 4725), span(9260, 10_000)])
    }

    func testSingleStretchedTokenDoesNotHideMeasuredSilence() {
        let result = PauseTrimming.trim(
            [span(0, 40_000)], quiet: [span(18_370, 20_070), span(22_000, 37_000)],
            speech: [span(18_000, 20_460), span(21_600, 37_400)]
        )
        XCTAssertEqual(result.removed, [span(18_627, 19_812), span(22_260, 36_740)])
    }

    func testLeadingTimestampOfLongWordCanReachBackIntoSilence() {
        let result = PauseTrimming.trim(
            [span(0, 21_000)], quiet: [span(18_370, 20_070)],
            speech: [span(17_840, 18_380), span(19_160, 20_420)]
        )
        XCTAssertEqual(result.removed, [span(18_640, 19_810)])
    }

    func testEarlyWordTimestampBeforeRetakeDoesNotLeaveBlankIntro() {
        let result = PauseTrimming.trim(
            [span(0, 4095), span(13_105, 18_805)],
            quiet: [span(0, 410), span(480, 1080), span(1170, 4140), span(11_620, 13_150)],
            speech: [span(3200, 4460), span(12_140, 13_400)]
        )
        XCTAssertEqual(result.removed, [span(0, 3960)])
    }

    func testParagraphGapSurvivesRecoveryWithItsSourceAndPlaybackMap() throws {
        var progress = PromptProgress(script: "Today we are testing the recorder.\n\nNext we will check the output.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        for (start, text) in [(0, "Today we are testing the recorder."), (16_000, "Next we will check the output.")] {
            let timing = [PromptProgress.TimedText(text: text, span: span(start, start + 1000))]
            progress.receive(text, isFinal: true, timing: timing)
            _ = planner.consume(progress.events)
        }
        let original = planner.finish(durationMs: 17_000)
        let boundaries = AcousticBoundaries(quiet: [span(1000, 16_000)], durationMs: 17_000)
        let edited = original.shorteningPauses(with: boundaries, speech: [])
        XCTAssertEqual(original.retained, [span(0, 17_000)])
        XCTAssertEqual(edited.pauseCuts, [span(1410, 15_590)])
        let restored = try JSONDecoder().decode(SegmentTimeline.self, from: JSONEncoder().encode(edited))
        XCTAssertEqual(restored.playbackMap?.map(\.source), [span(0, 1410), span(15_590, 17_000)])
        XCTAssertEqual(restored.playbackMap?.map(\.playback), [span(0, 1410), span(1410, 2820)])
        XCTAssertEqual(restored.shorteningPauses(with: boundaries, speech: []).retained, edited.retained)
    }

    private func span(_ start: Int, _ end: Int) -> PromptProgress.CaptureSpan {
        .init(startMs: start, endMs: end)
    }
}
