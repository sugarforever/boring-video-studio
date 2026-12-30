import XCTest
@testable import RecorderCore

final class ParagraphPlanTests: XCTestCase {
    typealias Span = PromptProgress.CaptureSpan

    func testFileOpeningSpansPreviousTailAndSilence() throws {
        let cues = PromptProgress(script: "We cover the steps. Check the recording.\n\nThe harbor grows quiet.").cues
        func plan(file: Bool, end: Int, interrupted: Int = 2) -> SegmentTimeline {
            var planner = SegmentTimeline.Planner(cues: cues)
            func sentence(_ cue: Int, _ start: Int, _ firstEnd: Int, _ end: Int, complete: Bool = true) {
                _ = planner.consume([
                    .matched(cue: cue, word: 0, startMs: start, endMs: firstEnd),
                    .matched(cue: cue, word: 2, startMs: end - 200, endMs: end),
                    .completed(cue: cue, matchedEnding: complete)
                ])
            }
            sentence(0, 171, 471, 2331, complete: file)
            sentence(1, 2391, 3171, 5031)
            _ = planner.consume([
                .matched(cue: 2, word: 0, startMs: 16910, endMs: 18550),
                .historicalRetake(cue: 0, interrupted: interrupted, wholeParagraph: true, verifiedOpening: true)
            ])
            sentence(0, file ? 18000 : 20320, file ? 20460 : 20380, 22240)
            sentence(1, 22510, 22690, end)
            return planner.finish(durationMs: 26000)
        }
        let live = plan(file: false, end: 24940)
        let file = plan(file: true, end: 24540)
        func review(_ source: SegmentTimeline, pause: Bool = true) -> SegmentTimeline {
            var gaps = [Span(startMs: 0, endMs: 170), Span(startMs: 4720, endMs: 5800),
                        Span(startMs: 24740, endMs: 25980)]
            if pause { gaps.append(Span(startMs: 18370, endMs: 20070)) }
            let boundaries = AcousticBoundaries(quiet: gaps, durationMs: 26000)
            return live.verifyingSplices(with: boundaries).incorporatingVerifiedParagraphs(
                from: source, confirmingWith: boundaries
            )
        }
        let recovered = review(try JSONDecoder().decode(SegmentTimeline.self, from: JSONEncoder().encode(file)))
        XCTAssertEqual(recovered.segments[0].readings?.last?.decision, .sourceConfirmed)
        XCTAssertEqual(recovered.retained, [
            Span(startMs: 20025, endMs: 24785), Span(startMs: 4765, endMs: 20025),
            Span(startMs: 24785, endMs: 26000)
        ])
        XCTAssertEqual(review(file, pause: false).retained, live.retained)
        XCTAssertEqual(review(plan(file: true, end: 24100)).retained, live.retained)
        XCTAssertEqual(review(plan(file: true, end: 24540, interrupted: 3)).retained, live.retained)
    }

    func testGrowingChainReplacesAllAttemptsInOneVerifiedCut() {
        var progress = PromptProgress(script: "Today we’ll introduce a product.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today", 100, &progress, &planner)
        for i in 1...85 { say("today we’ll", i * 600, &progress, &planner) }
        XCTAssertTrue(planner.timeline.proposedCuts.isEmpty)
        say("today we’ll introduce a product", 51600, &progress, &planner)
        let plan = planner.finish(durationMs: 53000)
        let quiet = [Span(startMs: 0, endMs: 100), Span(startMs: 51360, endMs: 51600)]
        let verified = plan.verifyingSplices(with: .init(quiet: quiet, durationMs: 53000))
        XCTAssertEqual(verified.retained, [Span(startMs: 51555, endMs: 53000)])
    }

    private func say(
        _ text: String, _ start: Int, _ progress: inout PromptProgress, _ planner: inout SegmentTimeline.Planner
    ) {
        let timing = text.split(separator: " ").enumerated().map { index, token in
            let time = start + 200 * index
            return PromptProgress.TimedText(text: String(token) + " ", span: Span(startMs: time, endMs: time + 160))
        }
        progress.receive(timing.map(\.text).joined(), isFinal: true, timing: timing)
        _ = planner.consume(progress.events)
    }

    func testResetNeedsFullCoverageAndTwoAcousticEdges() {
        var progress = PromptProgress(script: "So today we introduce a product.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("So today we introduce", 100, &progress, &planner)
        say("um sorry", 1200, &progress, &planner)
        say("start again today we", 2000, &progress, &planner)
        XCTAssertTrue(planner.timeline.proposedCuts.isEmpty)
        say("introduce a product", 3000, &progress, &planner)
        let plan = planner.finish(durationMs: 4000)
        let prefix = Span(startMs: 260, endMs: 370)
        let restart = Span(startMs: 2280, endMs: 2400)
        let verified = plan.verifyingSplices(with: .init(quiet: [prefix, restart], durationMs: 4000))
        XCTAssertEqual(verified.retained, [Span(startMs: 0, endMs: 325), Span(startMs: 2355, endMs: 4000)])
        XCTAssertEqual(plan.verifyingSplices(with: .init(quiet: [prefix], durationMs: 4000)).retained,
                       [Span(startMs: 0, endMs: 4000)])
    }
}
