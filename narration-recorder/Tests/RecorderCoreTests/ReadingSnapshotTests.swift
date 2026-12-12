import XCTest
@testable import RecorderCore

final class ReadingSnapshotTests: XCTestCase {
    let script = "Morning runners cross the narrow bridge. Bright lanterns fill the crowded square.\n\nHeavy clouds rise above the harbor."

    func testRevisedSpeechCannotEraseProgressOrManufactureEditingEvidence() {
        let base = PromptProgress(script: script)
        var screen = ReadingSnapshot(base)
        var long = base
        long.receive("Morning runners cross the narrow bridge Bright lanterns fill")
        screen.update(long, revision: 1)
        var short = base
        short.receive("Morning runners cross")
        screen.update(short, revision: 2)
        XCTAssertEqual(screen.current, 1)
        XCTAssertEqual(screen.reachedWords(in: 0).count, 6)
        XCTAssertEqual(screen.reachedWords(in: 1).count, 3)
        XCTAssertTrue(short.read.isEmpty)
        var revised = base
        revised.receive("Morning runners cross the narrow bridge Bright lanterns")
        screen.update(revised, revision: 3)
        XCTAssertEqual(screen.reachedWords(in: 1).count, 3)
        XCTAssertEqual(screen.alignment.states[1].spoken.count, 2)
    }

    func testRealRetakeRewindsAndStaleResultsCannotUndoIt() {
        var p = PromptProgress(script: script)
        p.receive("Morning runners cross the narrow bridge Bright lanterns fill the crowded square Heavy clouds rise", isFinal: true)
        var screen = ReadingSnapshot(p)
        let old = p
        p.receive("Morning runners cross the narrow", isFinal: true)
        screen.update(p, revision: 3)
        screen.update(old, revision: 2)
        XCTAssertEqual(screen.current, 0)
        XCTAssertEqual(screen.reachedWords(in: 0).count, 5)
        p.receive("bridge Bright lanterns fill the crowded square", isFinal: true)
        screen.update(p, revision: 4)
        XCTAssertEqual(screen.current, 2)
        XCTAssertEqual(screen.reachedWords(in: 2).count, 3)
    }
}
