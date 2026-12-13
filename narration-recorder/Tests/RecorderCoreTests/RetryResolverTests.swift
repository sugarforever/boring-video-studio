import XCTest
@testable import RecorderCore

final class RetryResolverTests: XCTestCase {
    typealias Span = PromptProgress.CaptureSpan

    private func say(_ text: String, at time: Int, to progress: inout PromptProgress) {
        let words = text.first?.isASCII == true ? text.split(separator: " ").map { String($0) + " " } : text.map(String.init)
        let timing = words.enumerated().map { index, text in
            let onset = time + index * 200
            return PromptProgress.TimedText(text: text, span: Span(startMs: onset, endMs: onset + 160))
        }
        progress.receive(words.joined(), isFinal: true, timing: timing)
    }

    private func retries(_ progress: PromptProgress) -> [[Span]] {
        progress.events.compactMap {
            if case let .phraseRetake(_, previous, restart, _) = $0 { return [previous, restart] }
            return nil
        }
    }

    func testResumeMustBeatBothContinuationAndHistoricalCandidate() {
        let candidate = RetryResolver.RereadCandidate(cue: 2, score: 5, required: 4, waits: false, scope: .paragraph)
        let tied = RetryResolver.rank([candidate], competing: 5, resumeScore: 5, resumeRequired: 4, isHan: false) { nil }
        XCTAssertFalse(tied.resume)
        XCTAssertNil(tied.cue)
        let interrupted = RetryResolver.rank([candidate], competing: 5, resumeScore: 6, resumeRequired: 4, isHan: false) { nil }
        XCTAssertTrue(interrupted.resume)
        XCTAssertNil(interrupted.cue)
    }

    func testGrowingChainHasOneSourceRangeAcrossPackets() {
        var progress = PromptProgress(script: "Today we’ll introduce a product.")
        say("Today", at: 100, to: &progress)
        for i in 1...85 {
            say("today we’ll", at: i * 600, to: &progress)
            XCTAssertTrue(retries(progress).isEmpty)
        }
        say("today we’ll introduce a product", at: 51600, to: &progress)
        XCTAssertEqual(retries(progress), [[Span(startMs: 100, endMs: 51360), Span(startMs: 51600, endMs: 51760)]])
        XCTAssertEqual(progress.firstRetakeWordInUpdate, 0)
        XCTAssertEqual(progress.read, [0])
    }

    func testExplicitResetConfirmsBeforeCoverageButCannotCutYet() {
        var progress = PromptProgress(script: "So today we introduce a product.")
        say("So today we introduce", at: 100, to: &progress)
        say("um sorry", at: 1200, to: &progress)
        say("start again today we", at: 2000, to: &progress)
        XCTAssertEqual(progress.firstRetakeWordInUpdate, 1)
        XCTAssertEqual(progress.confirmedPhraseEnd, 3)
        XCTAssertTrue(retries(progress).isEmpty)
        say("introduce a product", at: 3000, to: &progress)
        XCTAssertEqual(retries(progress), [[Span(startMs: 300, endMs: 2360), Span(startMs: 2400, endMs: 2560)]])
        XCTAssertEqual(progress.read, [0])
    }

    func testMandarinResetRetainsPrefixAndExcludesRemark() {
        var progress = PromptProgress(script: "那么今天我们来介绍新产品。")
        say("那么今天我们", at: 0, to: &progress)
        say("嗯重来一遍", at: 1500, to: &progress)
        say("今天我们来介绍新产品", at: 3000, to: &progress)
        XCTAssertEqual(progress.firstRetakeWordInUpdate, 2)
        XCTAssertEqual(retries(progress), [[Span(startMs: 400, endMs: 2460), Span(startMs: 3000, endMs: 3160)]])
        XCTAssertEqual(progress.read, [0])
    }

    func testExplicitMandarinCorrectionAndLongAsideAreDistinct() {
        for (remark, cut) in [("哎呀，不对，重新来。", true), ("这让我想起昨天开会时大家讨论的事情。", false)] {
            var progress = PromptProgress(script: "今天我们介绍一款新的产品。")
            say("今天我们介绍", at: 0, to: &progress)
            say(remark, at: 1500, to: &progress)
            say("今天我们介绍一款新的产品", at: 6500, to: &progress)
            XCTAssertEqual(!retries(progress).isEmpty, cut)
            XCTAssertEqual(progress.read, [0])
        }
    }

    func testShortOpeningWithoutContinuationIsTentative() {
        var progress = PromptProgress(script: "今天我们介绍一款新的产品。")
        say("今天", at: 0, to: &progress)
        say("今天", at: 800, to: &progress)
        XCTAssertEqual(progress.retakeCount, 0)
        XCTAssertNil(progress.firstRetakeWordInUpdate)
        XCTAssertTrue(progress.events.isEmpty)
    }

    func testMidSentenceRestartUsesOnlyTheRepeatedWords() {
        var progress = PromptProgress(script: "It's sunny and I'm going to the park.")
        say("It's sunny and I'm going", at: 0, to: &progress)
        say("I'm going to the park", at: 1500, to: &progress)
        XCTAssertEqual(progress.firstRetakeWordInUpdate, 3)
        XCTAssertEqual(retries(progress), [[Span(startMs: 600, endMs: 960), Span(startMs: 1500, endMs: 1660)]])
    }

    func testEmphasisAndUnrelatedCommentaryDoNotProduceCuts() {
        for (script, speech) in [
            ("This is very important.", "This is very very important"),
            ("This is very important today.", "This is very important very important today"),
            ("这件事非常重要。", "这件事非常非常重要"),
            ("So today we introduce a product.", "So today we sorry my friend called today we introduce a product")
        ] {
            var progress = PromptProgress(script: script)
            say(speech, at: 0, to: &progress)
            XCTAssertEqual(progress.retakeCount, 0, speech)
            XCTAssertTrue(retries(progress).isEmpty)
            XCTAssertEqual(progress.read, [0], speech)
        }
    }

    func testOverlappingTimingCannotAuthorizeCut() {
        var progress = PromptProgress(script: "So today we introduce a product.")
        say("So today we", at: 100, to: &progress)
        say("today we introduce a product", at: 300, to: &progress)
        XCTAssertTrue(retries(progress).isEmpty)
        XCTAssertEqual(progress.read, [0])
    }
}
