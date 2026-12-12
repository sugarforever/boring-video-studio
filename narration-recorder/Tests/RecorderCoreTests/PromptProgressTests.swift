import XCTest
@testable import RecorderCore

final class PromptProgressTests: XCTestCase {
    func testMandarinRestartAfterNoisyTailSurvivesLongerSpeechUpdates() {
        let first = "清晨的渡船刚靠岸，我在码头捡到一只蓝色的水杯"
        let second = "管理员把水杯放进失物招领箱"
        var base = PromptProgress(script: first + "。" + second + "。\n\n镇上的面包店七点开门。店员把刚出炉的面包摆上木架，整条街都闻得到香味。")
        base.receive("清晨的渡船刚刚考", isFinal: true)
        XCTAssertEqual(base.reachedWords(in: 0).count, 6)
        for length in [5, 6, second.count] {
            var progress = base
            progress.receive("，" + first + "，" + second.prefix(length), isFinal: length == second.count)
            XCTAssertEqual(progress.reachedWords(in: 0).count, progress.cues[0].wordRanges.count)
            XCTAssertEqual(progress.reachedWords(in: 1).count, length)
            XCTAssertEqual(progress.retakeCount, 1)
            if length == second.count {
                progress.receive("上的面包店，7:00开门，电源把刚出炉的面包摆上")
                XCTAssertEqual(progress.current, 3)
                XCTAssertEqual(progress.reachedWords(in: 0).count, progress.cues[0].wordRanges.count)
            }
        }
    }

    func testReadingPositionRestoresTheInterruptedParagraph() {
        let first = "Morning runners cross the narrow bridge."
        let second = "Bright lanterns fill the crowded square."
        let third = "Heavy clouds rise above the harbor."
        var progress = PromptProgress(script: [first, second, third].joined(separator: "\n\n"))
        XCTAssertNil(PromptProgress(script: "").readingParagraph)
        XCTAssertEqual(progress.paragraphCount, 3)
        for text in [first, second, "Heavy clouds rise"] { progress.receive(text, isFinal: true) }
        XCTAssertEqual(progress.readingParagraph, 3)
        progress.receive("Morning runners cross the narrow", isFinal: true)
        XCTAssertEqual(progress.readingParagraph, 1)
        XCTAssertEqual(progress.resumeParagraph, 3)
        progress.receive("bridge.", isFinal: true)
        XCTAssertEqual(progress.readingParagraph, 3)
        XCTAssertNil(progress.resumeParagraph)
        progress.receive("above the harbor.", isFinal: true)
        XCTAssertEqual(progress.readingParagraph, 3)
    }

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

    func testFinishingHistoricalRetakeRestoresExactInterruptedWordAndOtherHighlights() {
        var progress = PromptProgress(script: """
        Morning runners cross the narrow bridge.

        Bright lanterns fill the crowded square.

        Heavy clouds rise above the harbor.
        """)
        progress.receive("Morning runners cross the narrow bridge.", isFinal: true)
        progress.receive("Bright lanterns fill the crowded square.", isFinal: true)
        progress.receive("Heavy clouds rise", isFinal: true)
        progress.receive("Morning runners cross the narrow", isFinal: true)
        XCTAssertEqual(progress.current, 0)
        XCTAssertEqual(progress.retakeCue, 0)
        XCTAssertTrue(progress.isRereadingEarlierParagraph)
        XCTAssertEqual(progress.states[1].spoken.count, 6)
        XCTAssertEqual(progress.states[2].spoken.count, 3)
        progress.receive("bridge. above the harbor.", isFinal: true)
        XCTAssertFalse(progress.isRereadingEarlierParagraph)
        XCTAssertEqual(progress.read, [0, 1, 2])
        XCTAssertEqual(progress.states[2].spoken.count, 6)
    }

    func testSharedOpeningWaitsAndForwardWinsAnIdenticalMatch() {
        var progress = PromptProgress(script: """
        Today we are going to measure distance.

        Today we are going to measure weather.

        Today we are going to measure distance.
        """)
        progress.receive("Today we are going to measure distance.", isFinal: true)
        progress.receive("Today", isFinal: true)
        progress.receive("we are going to measure", isFinal: true)
        XCTAssertEqual(progress.retakeCount, 0)
        progress.receive("weather.", isFinal: true)
        XCTAssertEqual(progress.current, 2)
        progress.receive("Today we are going to measure distance.", isFinal: true)
        XCTAssertEqual(progress.retakeCount, 0)
        XCTAssertEqual(progress.current, 3)
        progress.receive("Today we are going to measure distance.", isFinal: true)
        XCTAssertEqual(progress.retakeCount, 0)
    }

    func testCanAbandonHistoricalRetakeAndResumeTheInterruptedParagraph() {
        var progress = PromptProgress(script: """
        Morning runners cross the narrow bridge.

        Bright lanterns fill the crowded square beside the station.
        """)
        progress.receive("Morning runners cross the narrow bridge.", isFinal: true)
        progress.receive("Bright lanterns fill", isFinal: true)
        progress.receive("Morning runners cross the narrow", isFinal: true)
        XCTAssertTrue(progress.isRereadingEarlierParagraph)
        progress.receive("the crowded square beside the station.", isFinal: true)
        XCTAssertFalse(progress.isRereadingEarlierParagraph)
        XCTAssertEqual(progress.current, 2)
        XCTAssertEqual(progress.states[0].spoken.count, 6)
    }

    func testRepeatedShortPhraseInsideSentenceIsNotAnInlineAddition() {
        var progress = PromptProgress(script: "Today we are testing the narration recorder.")
        progress.receive("Today we are testing the narration", isFinal: true)
        progress.receive("the narration", isFinal: true)
        progress.receive("recorder.", isFinal: true)
        XCTAssertEqual(progress.read, [0])
        XCTAssertEqual(progress.retakeCount, 1)
        XCTAssertTrue(progress.states[0].changes.isEmpty)
    }

    func testGarbledRetriesDoNotBlockTheNextRecognizableSentence() {
        var progress = PromptProgress(script: """
        Heavy clouds rise above the harbor. Bright lights mark the boats as they return.

        Finally, this sentence belongs at the end. Take your time and read the rest at your normal pace.
        """)
        progress.receive("Heavy clouds rise above the harbor.", isFinal: true)
        progress.receive("brightly marked boat as a return", isFinal: true)
        progress.receive("bright marks the boat and return", isFinal: true)
        XCTAssertEqual(progress.unalignedSpeech, "bright marks the boat and return")
        for _ in 0..<4 {
            progress.receive("bright marks the boat as a return", isFinal: true)
        }
        progress.receive("Finally this sentence belongs back to the end Take your time", isFinal: true)
        XCTAssertEqual(progress.current, 3)
        XCTAssertEqual(progress.read, [0, 2])
        XCTAssertTrue(progress.states[1].changes.isEmpty)
        XCTAssertFalse(progress.states[3].spoken.isEmpty)
        XCTAssertNil(progress.unalignedSpeech)
    }

    func testCleanRetryCanRecoverTheSameSentenceAfterUncertainSpeech() {
        var progress = PromptProgress(script: "Bright lights mark the boats as they return.")
        progress.receive("brightly marked boat as a return", isFinal: true)
        progress.receive("bright marks the boat and return", isFinal: true)
        progress.receive("Bright lights mark the boats as they return.", isFinal: true)
        XCTAssertEqual(progress.read, [0])
        XCTAssertTrue(progress.states[0].changes.isEmpty)
        XCTAssertNil(progress.unalignedSpeech)
    }

    func testBrightLightsRetryWithRecognitionErrorsReturnsToItsOwnLine() {
        var progress = PromptProgress(script: """
        Heavy clouds are moving across the harbor. Bright lights mark the boats as they return.

        Finally, we will cover three simple steps. This closing sentence should stay in the edited recording.
        """)
        progress.receive("Heavy clouds are moving across the harbor.", isFinal: true)
        progress.receive("by lights mark the cars as a return.", isFinal: true)
        XCTAssertEqual(progress.current, 2)
        progress.receive("Bright lights marks the boat as a return.", isFinal: true)
        XCTAssertEqual(progress.retakeCue, 1)
        XCTAssertEqual(progress.retakeCount, 1)
        XCTAssertEqual(progress.current, 2)
        XCTAssertTrue(progress.states[2].changes.isEmpty)
        XCTAssertEqual(progress.states[0].spoken.count, 7)
        XCTAssertNil(progress.unalignedSpeech)
        XCTAssertFalse(progress.states[1].changes.isEmpty)
    }

    func testSingleSentenceRetakeKeepsNeighboringSentenceHighlight() {
        var progress = PromptProgress(script: """
        Heavy clouds are moving across the harbor. Bright lights mark the boats as they return. Fog surrounds the island.

        Finally, we will cover three simple steps.
        """)
        progress.receive("Heavy clouds are moving across the harbor. Bright lights mark the boats as they return. Fog surrounds", isFinal: true)
        progress.receive("Bright lights mark the boats", isFinal: true)
        XCTAssertEqual(progress.current, 1)
        XCTAssertEqual(progress.states[2].spoken.count, 2)
        progress.receive("as they return. the island.", isFinal: true)
        XCTAssertEqual(progress.current, 3)
        XCTAssertEqual(progress.read, [0, 1, 2])
    }

    func testRealTakeWithSingularLightStillFindsTheEarlierSentence() {
        var progress = PromptProgress(script: """
        Heavy clouds are moving across the harbor. Bright lights mark the boats as they return.

        Finally, the harbor grows quiet. We can now listen to the finished recording.
        """)
        progress.receive("Heavy clouds are moving across a harbor bright lights", isFinal: true)
        progress.receive("mark the boat as a return", isFinal: true)
        progress.receive(". Bright light mark the boat as a return", isFinal: true)
        XCTAssertEqual(progress.firstRetakeCueInUpdate, 1)
        XCTAssertEqual(progress.current, 2)
        XCTAssertNil(progress.unalignedSpeech)
        XCTAssertTrue(progress.states[2].changes.isEmpty)
    }

    func testRealTakeRecoversParagraphThenContinuesDespiteASRErrors() {
        var progress = PromptProgress(script: """
        We will cover three simple steps. The first step is to check the recording.

        Heavy clouds are moving across the harbor. Bright lights mark the boats as they return.

        Finally, the harbor grows quiet. We can now listen to the finished recording.
        """)
        progress.receive("We will cover three simple steps. The first step is to check the recording", isFinal: true)
        progress.receive("heavy clouds are moving across a harbor", isFinal: true)
        progress.receive(". We have a cover three simple steps. The first step is to check the recording heavy clouds are moving across the harbor", isFinal: true)
        XCTAssertEqual(progress.firstRetakeCueInUpdate, 0)
        XCTAssertTrue(progress.events.contains {
            if case .historicalRetake(cue: 0, interrupted: 3, wholeParagraph: true, verifiedOpening: false) = $0 { return true }
            return false
        })
        progress.receive(". Bright lights mark the boat as a return. Finally, the Harbour grows poet. We can now listen to the finished recording", isFinal: true)
        XCTAssertEqual(progress.read, [0, 1, 2, 3, 4, 5])
        XCTAssertNil(progress.unalignedSpeech)
    }

    func testFuzzyTieBetweenHistoricalParagraphsKeepsThePromptInPlace() {
        var progress = PromptProgress(script: """
        We will cover three simple steps.

        We will cover three simple stories.

        Next we will review the recording settings.
        """)
        progress.receive("We will cover three simple steps.", isFinal: true)
        progress.receive("We will cover three simple stories.", isFinal: true)
        progress.receive("We have a cover three simple things.", isFinal: true)
        XCTAssertEqual(progress.current, 2)
        XCTAssertEqual(progress.retakeCount, 0)
    }

    func testMandarinPhraseMismatchDoesNotBlockTheMatchingContinuation() {
        var progress = PromptProgress(script: """
        这盒药丸需要分次服用，然后喝一杯温水。
        接下来我们看看包装上的注意事项。
        """)
        progress.receive("这盒要完了", isFinal: true)
        XCTAssertEqual(progress.current, 0)
        XCTAssertEqual(progress.reachedWords(in: 0), [0, 1])

        progress.receive("需要分次服用，然后喝一杯温水", isFinal: true)
        XCTAssertEqual(progress.current, 1)
        XCTAssertEqual(progress.read, [0])
        XCTAssertEqual(progress.reachedWords(in: 0), Set(progress.cues[0].wordRanges.indices))
        XCTAssertFalse(progress.states[0].spoken.contains(2))
        XCTAssertFalse(progress.states[0].spoken.contains(3))
        XCTAssertEqual(progress.retakeCount, 0)

        progress.receive("接下来我们看看包装上的注意事项", isFinal: true)
        XCTAssertEqual(progress.read, [0, 1])
        XCTAssertEqual(progress.retakeCount, 0)
    }

    func testMandarinHomophonesAdvanceDisplayWhileDifferentWordsRemainVisible() throws {
        var progress = PromptProgress(script: """
        渡船刚靠岸，码头上还飘着薄雾。
        镇上的面包店七点开门。店员把刚出炉的面包摆上木架，整条街都闻得到香味。
        我们会停下来拍三张照片，再顺着海边的小路回家。
        """)
        progress.receive("渡船港靠岸，码头上海飘着薄雾。", isFinal: true)
        progress.receive("镇上的面包店7:00开门。", isFinal: true)
        progress.receive("电源把刚出炉的面包摆上木架，整条街都稳在到香味。", isFinal: true)
        progress.receive("我们会停下来拍两张照片，再顺着海边的小路回家。", isFinal: true)

        func contextualText(_ cue: Int) -> String {
            let item = progress.cues[cue]
            return progress.states[cue].contextual.sorted().map { String(item.text[item.wordRanges[$0]]) }.joined()
        }
        XCTAssertEqual(contextualText(0), "刚还")
        XCTAssertEqual(contextualText(1), "点")
        XCTAssertEqual(contextualText(2), "店员闻")
        XCTAssertTrue(progress.states[0].changes.isEmpty)
        XCTAssertTrue(progress.states[1].changes.isEmpty)
        let uncertain = try XCTUnwrap(progress.states[2].changes.first)
        XCTAssertEqual(uncertain.original, "得")
        XCTAssertEqual(uncertain.spoken, "在")
        XCTAssertTrue(uncertain.requiresReview)
        XCTAssertEqual(progress.states[3].changes.map(\.original), ["三"])
        XCTAssertEqual(progress.states[3].changes.map(\.spoken), ["两"])
        XCTAssertTrue(progress.states[3].contextual.isEmpty)
    }

    func testMandarinContextRecoversAnAnchoredHomophoneAtTheEndOfACue() {
        var progress = PromptProgress(script: "我们沿着岸边慢慢走，听见远处传来一声汽笛。\n镇上的面包店七点开门。")
        progress.receive("我们沿着岸边慢慢走，听见远处传来一声气迪", isFinal: true)
        XCTAssertEqual(progress.current, 1)
        XCTAssertEqual(progress.states[0].contextual.count, 2)
        XCTAssertTrue(progress.states[0].changes.isEmpty)
        XCTAssertTrue(progress.events.contains {
            if case .completed(cue: 0, matchedEnding: false) = $0 { return true }
            return false
        })
    }

    func testSentenceEndingReviewRequiresIndependentTimedEvidenceFromTheSameOccurrence() throws {
        var progress = PromptProgress(script: "We will cover three simple steps. The first step is to check the recording.")
        func timing(_ words: [String], from start: Int) -> [PromptProgress.TimedText] {
            words.enumerated().map { index, word in
                let time = start + index * 200
                return .init(text: index == 0 ? word : " " + word, span: .init(startMs: time, endMs: time + 200))
            }
        }

        let first = ["We", "will", "cover", "three", "simple"]
        let original = timing(first, from: 200)
        progress.receive(original.map(\.text).joined(), isFinal: true, timing: original)
        let next = timing(["The", "first", "step", "is", "to", "check", "the", "recording."], from: 2000)
        progress.receive(next.map(\.text).joined(), isFinal: true, timing: next)
        let review = try XCTUnwrap(progress.endingReviews.first)
        XCTAssertEqual(progress.states[0].changes.map(\.original), ["steps"])
        XCTAssertFalse(progress.states[0].spoken.contains(5))
        XCTAssertFalse(progress.confirmEnding(review, with: original))
        XCTAssertFalse(progress.confirmEnding(review, with: timing(first + ["steps."], from: 2500)))
        XCTAssertFalse(progress.confirmEnding(review, with: timing(["cover", "two", "simple", "steps."], from: 600)))
        XCTAssertTrue(progress.confirmEnding(review, with: timing(first + ["steps."], from: 200)))
        XCTAssertTrue(progress.states[0].spoken.contains(5))
        XCTAssertTrue(progress.states[0].changes.isEmpty)
        XCTAssertFalse(progress.confirmEnding(review, with: timing(first + ["steps."], from: 200)))
    }

    func testShowsTentativeRetakeBeforeEvidenceIsEnoughToRewind() {
        var progress = PromptProgress(script: """
        We will cover three simple steps.

        Bright lights mark the boats as they return.

        Finally, the harbor grows quiet.
        """)
        progress.receive("We will cover three simple steps.", isFinal: true)
        progress.receive("Bright lights mark the boats as they return.", isFinal: true)
        progress.receive("We will cover")
        XCTAssertEqual(progress.possibleRetakeCue, 0)
        XCTAssertEqual(progress.current, 2)
        XCTAssertEqual(progress.retakeCount, 0)
        XCTAssertTrue(progress.events.isEmpty)
        progress.receive("three simple steps.", isFinal: true)
        XCTAssertNil(progress.possibleRetakeCue)
        XCTAssertEqual(progress.retakeCount, 1)
        XCTAssertEqual(progress.firstRetakeCueInUpdate, 0)
    }
}
