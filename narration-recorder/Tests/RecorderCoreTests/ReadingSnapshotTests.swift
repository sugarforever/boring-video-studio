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

    func testConfirmedMidSentenceRestartRefillsWithoutChangingAlignment() {
        var base = PromptProgress(script: "So today we introduce a brand new product.")
        base.receive("So today we introduce a brand", isFinal: true)
        var screen = ReadingSnapshot(base)
        let expected = [3, 4, 4, 4, 5]
        for (index, packet) in ["today we", "today we introduce", "today", "today we", "today we introduce a"].enumerated() {
            var provisional = base
            provisional.receive("sorry start again " + packet)
            screen.update(provisional, revision: index + 1)
            XCTAssertEqual(screen.reachedWords(in: 0), Set(0..<expected[index]), packet)
            XCTAssertEqual(screen.alignment.states[0].spoken.count, 6)
        }
        screen.update(base, revision: 5)
        XCTAssertEqual(screen.reachedWords(in: 0).count, 5)
        var empty = base
        empty.receive("")
        screen.update(empty, revision: 6)
        XCTAssertEqual(screen.reachedWords(in: 0).count, 5)
        var shorter = base
        shorter.receive("sorry start again today we")
        base.receive("sorry start again today we introduce a brand new product")
        screen.update(base, revision: 7)
        screen.update(shorter, revision: 8)
        XCTAssertEqual(screen.current, 1)
        XCTAssertEqual(screen.reachedWords(in: 0).count, 8)
        XCTAssertEqual(screen.read, [0])
    }

    func testAbandoningEarlierParagraphRestoresFillAndKeepsUnrelatedProgress() {
        var base = PromptProgress(script: script.replacingOccurrences(of: ". Bright", with: ".\n\nBright"))
        base.receive("Morning runners cross the narrow bridge Bright lanterns fill the crowded square Heavy clouds rise", isFinal: true)
        var screen = ReadingSnapshot(base)
        var longer = base
        longer.receive("above")
        screen.update(longer, revision: 1)
        base.receive("Morning runners cross the narrow", isFinal: true)
        screen.update(base, revision: 2)
        XCTAssertEqual(screen.current, 0)
        XCTAssertEqual((0...2).map { screen.reachedWords(in: $0).count }, [5, 6, 4])
        base.receive("above the harbor", isFinal: true)
        screen.update(base, revision: 3)
        XCTAssertEqual(screen.read, [0, 1, 2])
        XCTAssertEqual(screen.current, 3)
    }
}
