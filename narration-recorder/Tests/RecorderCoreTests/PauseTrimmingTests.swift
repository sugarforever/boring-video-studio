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

    private func span(_ start: Int, _ end: Int) -> PromptProgress.CaptureSpan {
        .init(startMs: start, endMs: end)
    }
}
