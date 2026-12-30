import XCTest
@testable import RecorderCore

final class MandarinWindowTests: XCTestCase {
    typealias Run = PromptProgress.TimedText
    typealias Span = PromptProgress.CaptureSpan

    private func runs(_ text: String, _ times: [Int]) -> [Run] {
        text.split(separator: " ").enumerated().map { index, token in
            Run(text: String(token), span: Span(startMs: times[index], endMs: times[index + 1]))
        }
    }

    func testConfirmedRetryRestoresCollapsedWordOnlyWithMatchingTimeAndContext() {
        let prompt = PromptProgress(script: "靠墙的书架上，摆着三本蓝色封面的旅行日记。")
        let first = runs("靠墙 的 书桌 上 摆着 三 本 蓝色 封面 的", Array(stride(from: 1000, through: 3000, by: 200)))
        let live = first + runs("靠墙 的 书架 上 摆着 三 本 蓝色 封面 的 旅行 日记",
                                Array(stride(from: 4000, through: 6400, by: 200)))
        let file = first + runs("靠 墙 的 书 架 上 的 三 本 蓝 色 封 面 的 旅 行 日 记",
                               [4000,4100,4200,4400,4500,4600,4800,5000,5200,5400,5500,5600,5700,5800,6000,6100,6200,6300,6400])
        let recovered = MandarinReviewConsensus.reconcile(source: file, live: live, prompt: prompt)
        XCTAssertEqual(recovered[16].text, "摆着")
        XCTAssertEqual(recovered[16].span, file[16].span)
        XCTAssertEqual(prompt.mandarinRetakeEvidence(in: recovered).retakes.count, 1)
        for word in ["三", "两"] {
            var numeric = file
            numeric[16] = Run(text: word, span: file[16].span)
            XCTAssertEqual(MandarinReviewConsensus.reconcile(source: numeric, live: live, prompt: prompt), numeric)
        }
        var shifted = file
        shifted[16] = Run(text: "的", span: .init(startMs: 5100, endMs: 5200))
        XCTAssertEqual(MandarinReviewConsensus.reconcile(source: shifted, live: live, prompt: prompt), shifted)
    }

    func testLiveSuffixMustResolveOneDisputedCharacterDuringTheSameWord() {
        let prompt = PromptProgress(script: "店员把刚出炉的面包摆上木架，整条街都闻得到香味。")
        let first = runs("店 员 把 刚 出 炉 的 面 包 摆 上 墨 架 整 条 街 都 闻 得 到 香 味", [
            36231, 38631, 38751, 38991, 39231, 39591, 39711, 39831, 40191, 40371, 41931, 42171,
            42531, 42711, 43131, 43251, 43731, 44031, 44391, 44631, 44751, 45351, 45471
        ])
        let last = runs("店 员 把 刚 出 炉 的 面 包 摆 上 木 架 整 条 街 都 闻 得 到 香 味", [
            48231, 48411, 48651, 48891, 49131, 49431, 49551, 49731, 49911, 50091, 50391, 50571,
            50751, 50931, 53091, 53331, 53571, 53811, 54111, 54291, 54411, 54651, 54771
        ])
        let live = runs("把 刚 出炉 的 面包 摆上 木架 整条街 都 闻 得到 香味", [
            38677, 39037, 39277, 39637, 39937, 40627, 42277, 42787, 43687, 43957, 44437, 44917, 45517
        ]) + runs("电源 把 刚 出炉 的 面包 摆上 木架 整条街 都 稳 在 到 香味", [
            48187, 48727, 48967, 49207, 49597, 49777, 50197, 50617, 51067, 53617, 53797, 54097, 54217, 54427, 54907
        ])
        let source = first + last
        XCTAssertEqual(prompt.mandarinRetakeEvidence(in: source).windows.count, 1)
        let evidence = prompt.mandarinRetakeEvidence(in: source, verifiedLive: live)
        XCTAssertEqual(evidence.retakes.count, 1)
        let gaps = [Span(startMs: 37420, endMs: 37860), Span(startMs: 38020, endMs: 38280),
                    Span(startMs: 45530, endMs: 47390), Span(startMs: 47540, endMs: 48240),
                    Span(startMs: 54830, endMs: 54950)]
        var planner = SegmentTimeline.Planner(cues: prompt.cues)
        let plan = planner.finish(durationMs: 56000)
        let verified = plan.incorporatingMandarinRetakes(evidence.retakes, boundaries: .init(quiet: gaps, durationMs: 56000))
        XCTAssertEqual(verified.proposedCuts, [Span(startMs: 37815, endMs: 45575)])
        var late = live
        late[6] = Run(text: "木架", span: Span(startMs: 42560, endMs: 42787))
        var changed = live
        changed[6] = Run(text: "墨架", span: live[6].span)
        for incomplete in [late, changed, Array(live.dropFirst(3))] {
            XCTAssertTrue(prompt.mandarinRetakeEvidence(in: source, verifiedLive: incomplete).retakes.isEmpty)
        }
        var numeric = source
        numeric[11] = Run(text: "三", span: first[11].span)
        XCTAssertTrue(prompt.mandarinRetakeEvidence(in: numeric, verifiedLive: live).retakes.isEmpty)
    }

    func testCameraWindowNeedsIndependentReadingsAndMeasuredSilence() {
        let prompt = PromptProgress(script: "清晨的渡船刚靠岸，码头上还飘着薄雾。")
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
