import XCTest
@testable import RecorderCore

final class MandarinWindowTests: XCTestCase {
    typealias Run = PromptProgress.TimedText
    typealias Span = PromptProgress.CaptureSpan

    func testCameraWindowNeedsIndependentReadingsAndMeasuredSilence() {
        let prompt = PromptProgress(script: "清晨的渡船刚靠岸，码头上还飘着薄雾。")
        func runs(_ text: String, _ times: [Int]) -> [Run] {
            text.split(separator: " ").enumerated().map { index, token in
                Run(text: String(token), span: Span(startMs: times[index], endMs: times[index + 1]))
            }
        }
        let source = runs("清 晨 的 渡 船 刚 考 完 码 头 上 还 飘 着 薄 雾", [
            3200, 4460, 4640, 4940, 5420, 5720, 6260, 6440, 6680, 7460, 7700, 7940, 8300, 8780, 9020, 9380, 9620
        ]) + runs("清 晨 的 渡 船 刚 靠 岸 。 码 头 上 还 飘 着 薄 雾", [
            12140, 13400, 13640, 13760, 13880, 14120, 14540, 14660, 14900, 15320, 15800, 16040, 16220, 16640,
            17060, 17300, 17600, 17780
        ])
        let first = runs("清晨 的 渡船 港 靠岸 码头 上海 飘着 薄雾", [
            4039, 4669, 5059, 5809, 6169, 6709, 7639, 8329, 9079, 9679
        ])
        let last = runs("清晨 的 渡船 刚 靠岸 码头 上 还 飘着 薄雾", [
            13099, 13519, 13669, 14149, 14359, 14959, 16039, 16339, 16699, 17299, 17839
        ])
        let fileOnly = prompt.mandarinRetakeEvidence(in: source)
        XCTAssertTrue(fileOnly.retakes.isEmpty)
        XCTAssertEqual(fileOnly.windows.count, 1)
        let evidence = prompt.mandarinRetakeEvidence(in: source, verifiedLive: first + last)
        XCTAssertEqual(evidence.retakes.count, 1)
        XCTAssertTrue(evidence.windows.isEmpty)
        var planner = SegmentTimeline.Planner(cues: prompt.cues)
        let plan = planner.finish(durationMs: 20000)
        let quiet = [Span(startMs: 1170, endMs: 4140), Span(startMs: 9610, endMs: 11570),
                     Span(startMs: 11620, endMs: 13150), Span(startMs: 17790, endMs: 18300)]
        func cuts(_ intervals: [Span]) -> [Span] {
            plan.incorporatingMandarinRetakes(evidence.retakes,
                boundaries: .init(quiet: intervals, durationMs: 20000)).proposedCuts
        }
        XCTAssertEqual(cuts(quiet), [Span(startMs: 4095, endMs: 13105)])
        XCTAssertTrue(cuts([]).isEmpty)
        var changed = first
        changed[4] = Run(text: "离岸", span: first[4].span)
        var late = last
        late[9] = Run(text: "薄雾", span: Span(startMs: 17299, endMs: 18100))
        for uncertain in [changed + last, first + late, first + runs("稍等", [10300, 10900]) + last] {
            XCTAssertTrue(prompt.mandarinRetakeEvidence(in: source, verifiedLive: uncertain).retakes.isEmpty)
        }
    }
}
