import XCTest
@testable import RecorderCore

final class SpeechLocatorTests: XCTestCase {
    func testRewordingKeepsTheActualNumberAndMatchesContinuation() {
        var progress = PromptProgress(script: "Today we introduce three useful new features.")
        progress.receive("Today we introduce four")
        progress.receive("useful new features.", isFinal: true)
        XCTAssertEqual(progress.states[0].changes.map(\.spoken), ["four"])
        XCTAssertFalse(progress.states[0].spoken.contains(3))
        XCTAssertEqual(progress.read, [0])
        XCTAssertEqual(progress.retakeCount, 0)
    }

    func testSkipWholeParagraphThenDisambiguateSharedOpening() {
        var progress = PromptProgress(script: """
            Welcome everyone.
            First we walk around. Next we buy fruit. After lunch we go home.
            A quiet train arrives at the station.
            A quiet train arrives at the harbor.
            """)
        progress.receive("Welcome everyone.", isFinal: true)
        progress.receive("A quiet train arrives at the")
        XCTAssertEqual(progress.current, 1)
        progress.receive("harbor.", isFinal: true)
        XCTAssertEqual(progress.read, [0, 5])
        for cue in 1...4 {
            XCTAssertTrue(progress.reachedWords(in: cue).isEmpty)
        }
    }

    func testLongAsideResumesAtInterruptedWordWithSourceTimes() {
        var progress = PromptProgress(script: "At dawn we cross the narrow bridge together.")
        progress.receive("At dawn we", isFinal: true)
        for index in 0..<10 {
            let aside = "Some unrelated thoughts about yesterday and tomorrow"
            progress.receive(aside, isFinal: true, timing: [
                .init(text: aside, span: .init(startMs: index * 3000, endMs: (index + 1) * 3000))
            ])
            XCTAssertEqual(progress.states[0].spoken, [0, 1, 2])
            XCTAssertTrue(progress.events.isEmpty)
        }
        progress.receive("cross the", timing: [.init(text: "cross the", span: .init(startMs: 30000, endMs: 31000))])
        XCTAssertTrue(progress.events.isEmpty)
        progress.receive("narrow bridge together.", isFinal: true, timing: [
            .init(text: "narrow bridge together.", span: .init(startMs: 31000, endMs: 32500))
        ])
        XCTAssertEqual(progress.retakeCount, 0)
        XCTAssertEqual(progress.read, [0])
        XCTAssertTrue(progress.states[0].changes.isEmpty)
        XCTAssertEqual(progress.events.compactMap { event -> Int? in
            if case let .matched(_, _, start, _) = event { return start }
            return nil
        }, [30000, 31000])
        XCTAssertEqual(progress.events.compactMap { event -> Int? in
            if case let .matched(_, _, _, end) = event { return end }
            return nil
        }, [31000, 32500])
    }
}
