import XCTest
@testable import RecorderCore

final class PromptProgressTests: XCTestCase {
    func testWordsStartUnmarkedAndOnlyRecognizedWordsTurnRed() {
        var progress = PromptProgress(script: "Today we are testing the recorder. Then we review the take.")
        XCTAssertTrue(progress.states[0].spoken.isEmpty)
        progress.receive("Today we are")
        XCTAssertEqual(progress.states[0].spoken, [0, 1, 2])
        XCTAssertTrue(progress.states[1].spoken.isEmpty)
    }

    func testRetakeRewindsEvenWhenItArrivesInTheSameTranscript() {
        var progress = PromptProgress(script: "Today we are testing the recorder. Here is the next sentence.")
        progress.receive("Today we are testing the recorder. Here is today we are")
        XCTAssertEqual(progress.current, 0)
        XCTAssertEqual(progress.retakeCount, 1)
        XCTAssertEqual(progress.states[0].spoken, [0, 1, 2])
        XCTAssertTrue(progress.states[1].spoken.isEmpty)
        progress.receive("testing the recorder")
        XCTAssertEqual(progress.current, 1)
        XCTAssertEqual(progress.retakeCount, 1)
    }

    func testDiffWithReplacementInsertionAndDeletion() {
        var progress = PromptProgress(script: "We will cover three simple steps in the next test.")
        progress.receive("We will cover two very simple steps in the test")
        XCTAssertEqual(progress.states[0].changes.map(\.original), ["three", "next"])
        XCTAssertEqual(progress.states[0].changes.map(\.spoken), ["two very", ""])
        XCTAssertFalse(progress.states[0].spoken.contains(3))
        var addition = PromptProgress(script: "Now let's run the final test.")
        addition.receive("Now let's quickly run the final test")
        XCTAssertEqual(addition.states[0].changes.map(\.original), [""])
        XCTAssertEqual(addition.states[0].changes.map(\.spoken), ["quickly"])
    }

    func testIncompleteWordsAndCommonPhrasesDoNotCreatePrematureMarks() {
        var progress = PromptProgress(script: "Today we test sound. Today we test video.")
        var partial = progress
        partial.receive("Today we te")
        XCTAssertEqual(partial.states[0].spoken, [0, 1])
        XCTAssertTrue(partial.states[0].changes.isEmpty)
        progress.receive("Today we test sound. Today we test video")
        XCTAssertEqual(progress.retakeCount, 0)
        XCTAssertEqual(progress.read, [0, 1])
    }

    func testOffScriptSpeechStaysSeparateUntilThereIsAnAnchor() {
        var progress = PromptProgress(script: "Today we are testing the recorder.")
        progress.receive("Hello everyone and welcome", isFinal: true)
        XCTAssertEqual(progress.unalignedSpeech, "Hello everyone and welcome")
        XCTAssertTrue(progress.states[0].spoken.isEmpty)
        progress.receive("Today we are testing the recorder", isFinal: true)
        XCTAssertNil(progress.unalignedSpeech)
        XCTAssertEqual(progress.states[0].changes.map(\.spoken), ["Hello everyone and welcome"])
    }

    func testDigitsFromRecognitionMatchSpelledOutNumbers() {
        var progress = PromptProgress(script: "We cover three steps. 我们看两个例子。")
        progress.receive("We cover 3 steps. 我们看2个例子。", isFinal: true)
        XCTAssertEqual(progress.read, [0, 1])
        XCTAssertTrue(progress.states.allSatisfy { $0.changes.isEmpty })
    }

    func testChangeRangesLocateTheExactWordAndTrailingInsertion() throws {
        var progress = PromptProgress(script: "We cover three steps and three more examples.\nNow we review the take.")
        progress.receive("We cover three steps and two more examples today. Now we review the take.", isFinal: true)
        let edits = progress.states[0].changes
        let cue = progress.cues[0]
        XCTAssertEqual(edits.count, 2)
        let replacement = try XCTUnwrap(edits.first)
        XCTAssertEqual(replacement.range, cue.wordRanges[5])
        XCTAssertEqual(cue.text[replacement.range], "three")
        let addition = try XCTUnwrap(edits.last)
        XCTAssertTrue(addition.range.isEmpty)
        XCTAssertEqual(cue.text[addition.range.lowerBound...], ".")
        XCTAssertEqual(addition.spoken, "today")
        XCTAssertTrue(progress.states[1].changes.isEmpty)
    }

    func testSplitSpeechAdvancesAcrossChineseAndEnglishWithoutChangingTheScript() {
        var progress = PromptProgress(script: "现在开始介绍。我们来看第一个例子。\nHello, world!")
        XCTAssertEqual(progress.cues.map(\.text), ["现在开始介绍。", "我们来看第一个例子。", "Hello, world!"])
        progress.receive("现在开始")
        XCTAssertEqual(progress.current, 0)
        XCTAssertTrue(progress.read.isEmpty)
        progress.receive("介绍 我们来看第一个例子")
        XCTAssertEqual(progress.current, 2)
        XCTAssertEqual(progress.read, [0, 1])
        progress.receive("hello world")
        XCTAssertEqual(progress.read, [0, 1, 2])
    }

    func testLimitedRewordingAndSkippedLineDoNotMarkUnspokenLineAsRead() {
        var progress = PromptProgress(script: "这里是很长的一段开场白。\n接下来我们分享三个实用的方法。\n最后欢迎你们在评论区留言。")
        progress.receive("无关文字")
        XCTAssertEqual(progress.current, 0)
        progress.receive("接下来我们分享三个实用的方法")
        XCTAssertEqual(progress.read, [1])
        progress.receive("最后请你们在评论区留言")
        XCTAssertEqual(progress.read, [1, 2])
    }

    func testCorrectsNearEndRecognitionWithoutAdvancingOnPartialSpeech() {
        var progress = PromptProgress(script: "接下来我们一起看看这个例子。\n最后感谢你的收听。")
        progress.receive("接下来我们一起看看这个")
        XCTAssertTrue(progress.read.isEmpty)
        progress.receive("日子")
        XCTAssertEqual(progress.read, [0])
        XCTAssertEqual(progress.current, 1)
    }
}
