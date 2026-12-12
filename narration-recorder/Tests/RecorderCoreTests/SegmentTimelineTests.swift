import AVFoundation
import XCTest
@testable import RecorderCore

@MainActor
final class SegmentTimelineTests: XCTestCase {
    func testRestartCutsOnlyAfterReplacementFinishesAndKeepsAdLib() {
        var progress = PromptProgress(script: "Today we are testing the recorder.\n\nNext we will check the output.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are", at: 100, progress: &progress, planner: &planner)
        say("Today we are testing the recorder.", at: 1200, progress: &progress, planner: &planner)
        say("Next we will inspect the output.", at: 3000, progress: &progress, planner: &planner)
        let timeline = planner.finish(durationMs: 6000)
        XCTAssertEqual(timeline.segments.map(\.completed), [true, true])
        XCTAssertEqual(timeline.segments.map(\.retakes), [1, 0])
        XCTAssertEqual(timeline.retained, [.init(startMs: 0, endMs: 100), .init(startMs: 1120, endMs: 6000)])
        XCTAssertEqual(timeline.appliedCutCount, 1)
        XCTAssertEqual(progress.states[1].changes.first?.spoken, "inspect")
    }

    func testEarlierCompleteParagraphCanBeRepeatedImmediately() {
        var progress = PromptProgress(script: "Today we are testing the recorder. We appreciate your help.\n\nTomorrow we'll share a recap.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are testing the recorder. We appreciate your help.", at: 100, progress: &progress, planner: &planner)
        say("Today we are testing the recorder.", at: 2500, progress: &progress, planner: &planner)
        XCTAssertTrue(planner.timeline.proposedCuts.isEmpty)
        say("We appreciate your help.", at: 3800, progress: &progress, planner: &planner)
        XCTAssertEqual(planner.finish(durationMs: 5600).retained,
                       [.init(startMs: 0, endMs: 100), .init(startMs: 2500, endMs: 4200),
                        .init(startMs: 1100, endMs: 2500), .init(startMs: 4200, endMs: 5600)])
    }

    func testUnfinishedReplacementOrUnverifiedTimingKeepsOriginal() {
        var progress = PromptProgress(script: "Today we are testing the recorder.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are", at: 100, progress: &progress, planner: &planner)
        say("Today we are", at: 1200, progress: &progress, planner: &planner)
        XCTAssertEqual(planner.finish(durationMs: 5000).appliedCutCount, 0)
        say("testing the recorder.", at: 2400, progress: &progress, planner: &planner)
        planner.invalidateTiming()
        XCTAssertEqual(planner.finish(durationMs: 5000).retained, [.init(startMs: 0, endMs: 5000)])
    }

    func testWaveExportStitchesSamplesAndLeavesOriginalUntouched() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let original = folder.appendingPathComponent("original.wav")
        let output = folder.appendingPathComponent("edited.wav")
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1))
        let writer = try AVAudioFile(forWriting: original, settings: format.settings)
        let input = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 32_000))
        input.frameLength = 32_000
        let inputSamples = try XCTUnwrap(input.floatChannelData).pointee
        for frame in 0..<32_000 {
            inputSamples[frame] = frame < 1600 ? 0.125 : frame < 17_920 ? 0.25 : 0.5
        }
        try writer.write(from: input)
        writer.close()
        let originalData = try Data(contentsOf: original)

        var progress = PromptProgress(script: "Today we are testing the recorder.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are", at: 100, progress: &progress, planner: &planner)
        say("Today we are testing the recorder.", at: 1200, progress: &progress, planner: &planner)
        let duration = try await EditedMedia.export(
            original: original, output: output, mode: .audio, timeline: planner.finish(durationMs: 2000)
        )
        XCTAssertEqual(duration, 980)
        let file = try AVAudioFile(forReading: output)
        XCTAssertEqual(file.length, 15_680)
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 15_680))
        try file.read(into: buffer)
        let samples = try XCTUnwrap(buffer.floatChannelData).pointee
        XCTAssertEqual(samples[1599], 0.125, accuracy: 0.0001)
        XCTAssertEqual(samples[1600], 0.5, accuracy: 0.0001)
        XCTAssertEqual(try Data(contentsOf: original), originalData)
    }

    func testDistantRetakeReplacesOriginalWithoutMovingInterveningSpeech() {
        let lines = [
            "Morning runners cross the narrow bridge.", "Bright lanterns fill the crowded square.",
            "Several guests board the evening train.", "Heavy clouds rise above the harbor.",
            "Quiet gardens surround the public library.", "Winter visitors bring their own blankets."
        ]
        var progress = PromptProgress(script: lines.joined(separator: "\n\n"))
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        for (index, line) in lines.enumerated() {
            say(line, at: 100 + index * 1000, progress: &progress, planner: &planner)
        }
        let edited = "Morning runners cross the narrow bridge."
        say(edited, at: 6300, progress: &progress, planner: &planner)
        let timeline = planner.finish(durationMs: 7400)
        XCTAssertEqual(timeline.segments[0].replacement?.renditions, [.init(startMs: 6300, endMs: 6900)])
        XCTAssertEqual(timeline.retained, [
            .init(startMs: 0, endMs: 100), .init(startMs: 6300, endMs: 6900),
            .init(startMs: 700, endMs: 6300), .init(startMs: 6900, endMs: 7400)
        ])
        XCTAssertEqual(timeline.appliedCutCount, 1)
    }

    func testReplacesParagraphRecordedOnBothSidesOfEarlierReread() {
        let first = "Morning runners cross the narrow bridge."
        let second = "Bright lanterns fill the crowded square."
        var progress = PromptProgress(script: first + "\n\n" + second)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say(first, at: 100, progress: &progress, planner: &planner)
        say("Bright lanterns fill", at: 1000, progress: &progress, planner: &planner)
        say(first, at: 1700, progress: &progress, planner: &planner)
        say("the crowded square.", at: 2500, progress: &progress, planner: &planner)
        say(second, at: 3200, progress: &progress, planner: &planner)
        let timeline = planner.finish(durationMs: 4100)
        XCTAssertEqual(timeline.segments[1].replacement?.original, [
            .init(startMs: 1000, endMs: 1300), .init(startMs: 2500, endMs: 2800)
        ])
        XCTAssertEqual(timeline.retained, [
            .init(startMs: 0, endMs: 100), .init(startMs: 1700, endMs: 2300),
            .init(startMs: 700, endMs: 1000), .init(startMs: 3200, endMs: 3800),
            .init(startMs: 1300, endMs: 1700), .init(startMs: 2300, endMs: 2500),
            .init(startMs: 2800, endMs: 3200), .init(startMs: 3800, endMs: 4100)
        ])
    }

    func testLatestFinishedRetakeWinsAndUnfinishedAudioStays() {
        let first = "Morning runners cross the narrow bridge."
        let second = "Bright lanterns fill the crowded square."
        var progress = PromptProgress(script: first + "\n\n" + second)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say(first, at: 100, progress: &progress, planner: &planner)
        say(second, at: 1000, progress: &progress, planner: &planner)
        say(first, at: 2000, progress: &progress, planner: &planner)
        say(first, at: 3000, progress: &progress, planner: &planner)
        say("Morning runners cross the narrow", at: 4000, progress: &progress, planner: &planner)
        let timeline = planner.finish(durationMs: 4800)
        XCTAssertEqual(timeline.segments[0].retakes, 3)
        XCTAssertEqual(timeline.segments[0].replacement?.renditions.count, 2)
        XCTAssertEqual(timeline.retained, [
            .init(startMs: 0, endMs: 100), .init(startMs: 3000, endMs: 3600),
            .init(startMs: 700, endMs: 2000), .init(startMs: 2600, endMs: 3000),
            .init(startMs: 3600, endMs: 4800)
        ])
    }

    func testChineseTimedRunsAnchorOnlyTheTwoEndsOfTheRun() {
        let first = "今天我们一起测试录音。"
        let second = "接下来我们检查最终结果。"
        var progress = PromptProgress(script: first + "\n\n" + second)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        for (text, start) in [(first, 100), (second, 1500), (first, 2900)] {
            let time = PromptProgress.CaptureSpan(startMs: start, endMs: start + 900)
            progress.receive(text, isFinal: true, timing: [.init(text: text, span: time)])
            _ = planner.consume(progress.events)
        }
        XCTAssertEqual(planner.finish(durationMs: 4200).retained, [
            .init(startMs: 0, endMs: 100), .init(startMs: 2900, endMs: 3800),
            .init(startMs: 1000, endMs: 2900), .init(startMs: 3800, endMs: 4200)
        ])
    }

    func testMultiSentenceHistoricalRetakeKeepsSpokenChangeWithinAnchors() {
        let first = "Morning runners cross the narrow bridge. They see three boats coming in."
        let second = "Bright lanterns fill the crowded square."
        var progress = PromptProgress(script: first + "\n\n" + second)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say(first, at: 100, progress: &progress, planner: &planner)
        say(second, at: 1800, progress: &progress, planner: &planner)
        say("Morning runners cross the narrow bridge. They see two boats coming in.",
            at: 3000, progress: &progress, planner: &planner)
        XCTAssertEqual(progress.states[1].changes.first?.spoken, "two")
        XCTAssertEqual(planner.finish(durationMs: 4800).segments[0].replacement?.renditions,
                       [.init(startMs: 3000, endMs: 4200)])
    }

    func testJumpBetweenHistoricalTargetsDoesNotCommitAbandonedRendition() {
        let first = "Morning runners cross the narrow bridge."
        let second = "Bright lanterns fill the crowded square."
        let third = "Heavy clouds rise above the harbor."
        var progress = PromptProgress(script: [first, second, third].joined(separator: "\n\n"))
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say(first, at: 100, progress: &progress, planner: &planner)
        say(second, at: 1000, progress: &progress, planner: &planner)
        say("Heavy clouds rise", at: 2000, progress: &progress, planner: &planner)
        say("Morning runners cross the narrow", at: 2800, progress: &progress, planner: &planner)
        say(second, at: 3600, progress: &progress, planner: &planner)
        say("above the harbor.", at: 4400, progress: &progress, planner: &planner)
        let timeline = planner.finish(durationMs: 5000)
        XCTAssertEqual(progress.read, [0, 1, 2])
        XCTAssertNil(timeline.segments[0].replacement)
        XCTAssertEqual(timeline.segments[1].replacement?.renditions.first?.startMs, 3600)
        XCTAssertTrue(timeline.retained.contains { $0.startMs <= 2800 && $0.endMs >= 3300 })
    }

    func testPhraseRetakeRemovesFirstOccurrenceOnlyWithSourceTiming() {
        let sentence = "Today we are testing the narration recorder."
        var progress = PromptProgress(script: sentence)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are testing the narration", at: 100, wordMs: 200, progress: &progress, planner: &planner)
        say("the narration recorder.", at: 1500, wordMs: 200, progress: &progress, planner: &planner)

        XCTAssertEqual(planner.finish(durationMs: 2300).retained,
                       [.init(startMs: 0, endMs: 900), .init(startMs: 1420, endMs: 2300)])
        planner.invalidateTiming()
        XCTAssertEqual(planner.finish(durationMs: 2300).retained, [.init(startMs: 0, endMs: 2300)])
    }

    func testOneInflectionInAbandonedPhraseCanBeVerifiedAgainstTheContinuation() {
        let sentence = "Today we are testing the narration recorder."
        var progress = PromptProgress(script: sentence)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are testing the narrations", at: 100, wordMs: 200, progress: &progress, planner: &planner)
        say("the narration recorder.", at: 1500, wordMs: 200, progress: &progress, planner: &planner)
        XCTAssertEqual(progress.retakeCount, 1)
        XCTAssertTrue(progress.states[0].changes.isEmpty)
        XCTAssertEqual(planner.finish(durationMs: 2300).retained,
                       [.init(startMs: 0, endMs: 900), .init(startMs: 1420, endMs: 2300)])
    }

    func testVerifiedSentenceRetakeDisplacesOnlyThatSentence() {
        let first = "Heavy clouds are moving across the harbor."
        let second = "Bright lights mark the boats as they return."
        let third = "Finally, we will cover three simple steps."
        var progress = PromptProgress(script: first + " " + second + "\n\n" + third)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say(first, at: 100, progress: &progress, planner: &planner)
        say(second, at: 1000, progress: &progress, planner: &planner)
        say(second, at: 2500, progress: &progress, planner: &planner)
        say(third, at: 3900, progress: &progress, planner: &planner)
        let timeline = planner.finish(durationMs: 4800)
        XCTAssertEqual(timeline.segments[0].sentenceReplacements?.count, 1)
        XCTAssertEqual(timeline.retained, [
            .init(startMs: 0, endMs: 1000), .init(startMs: 2500, endMs: 3300),
            .init(startMs: 1800, endMs: 2500), .init(startMs: 3300, endMs: 4800)
        ])
    }

    func testApproximateSentenceRecoveryDoesNotGenerateACut() {
        let first = "Heavy clouds are moving across the harbor."
        let second = "Bright lights mark the boats as they return."
        let third = "Finally, we will cover three simple steps."
        var progress = PromptProgress(script: first + " " + second + "\n\n" + third)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say(first, at: 100, progress: &progress, planner: &planner)
        say(second, at: 1000, progress: &progress, planner: &planner)
        say("Bright lights marks the boat as a return.", at: 2500, progress: &progress, planner: &planner)
        XCTAssertEqual(progress.retakeCue, 1)
        let timeline = planner.finish(durationMs: 4300)
        XCTAssertNil(timeline.segments[0].sentenceReplacements)
        XCTAssertEqual(timeline.retained, [.init(startMs: 0, endMs: 4300)])
    }

    func testMandarinReviewRemovesAnEarlierCompleteReadingAtVerifiedQuietBoundaries() {
        let prompt = PromptProgress(script: "清晨的渡船刚靠岸。")
        var planner = SegmentTimeline.Planner(cues: prompt.cues)
        let live = planner.finish(durationMs: 5300)
        let transcript = timedHan("清晨的渡船港靠岸", at: 100, openingDuration: 800) +
            timedHan("清晨的舵船刚靠岸", at: 2700, openingDuration: 800)
        let retakes = prompt.mandarinRetakeEvidence(in: transcript).retakes
        XCTAssertEqual(retakes.count, 1)
        let quiet = AcousticBoundaries(quiet: [
            .init(startMs: 0, endMs: 420), .init(startMs: 610, endMs: 750),
            .init(startMs: 1980, endMs: 3150), .init(startMs: 4580, endMs: 5300)
        ], durationMs: 5300)
        let result = live.incorporatingMandarinRetakes(retakes, boundaries: quiet)
        XCTAssertEqual(result.proposedCuts, [.init(startMs: 375, endMs: 3105)])
        XCTAssertEqual(result.retained, [.init(startMs: 0, endMs: 375), .init(startMs: 3105, endMs: 5300)])
        let unsafe = AcousticBoundaries(quiet: [], durationMs: 5300)
        XCTAssertEqual(live.incorporatingMandarinRetakes(retakes, boundaries: unsafe).retained, live.retained)
    }

    func testMandarinReviewPreservesChangedWordingAndInterveningSpeech() {
        let line = "我们会拍三张照片"
        let prompt = PromptProgress(script: line + "。")
        let first = timedHan(line, at: 100)
        let changed = timedHan("我们会拍两张照片", at: 2500)
        let aside = timedHan("先等一下", at: 1800)
        let repeatRead = timedHan(line, at: 3000)
        XCTAssertTrue(prompt.mandarinRetakeEvidence(in: first + changed).retakes.isEmpty)
        XCTAssertTrue(prompt.mandarinRetakeEvidence(in: first + aside + repeatRead).retakes.isEmpty)
        let repeatedScript = PromptProgress(script: line + "。\n" + line + "。")
        XCTAssertTrue(repeatedScript.mandarinRetakeEvidence(in: first + repeatRead).retakes.isEmpty)
    }

    func testMandarinReviewCutsAbandonedPrefixAndEarlierCompleteReading() {
        let prompt = PromptProgress(script: "雨刚停，我沿着路灯一路走到街角的小剧场。")
        let abandoned = timedHan("鱼缸停我沿着路灯一路走到", at: 1000)
        let complete = timedHan("鱼缸停我沿着路灯一路走到街角的小剧场", at: 4000)
        let last = timedHan("与钢琴我沿着路灯一路走到街角的小剧场", at: 8000)
        var planner = SegmentTimeline.Planner(cues: prompt.cues)
        let live = planner.finish(durationMs: 12000)
        let quiet = AcousticBoundaries(quiet: [
            .init(startMs: 0, endMs: 1000), .init(startMs: 2800, endMs: 4000),
            .init(startMs: 6850, endMs: 8000), .init(startMs: 10850, endMs: 12000)
        ], durationMs: 12000)
        let evidence = prompt.mandarinRetakeEvidence(in: abandoned + complete + last)
        let result = live.incorporatingMandarinRetakes(evidence.retakes, boundaries: quiet)
        XCTAssertEqual(result.proposedCuts, [
            .init(startMs: 955, endMs: 3955), .init(startMs: 3955, endMs: 7955)
        ])
    }

    func testMandarinReviewRecognizesRepeatedClauseBeforeLongSentence() {
        let line = "我们打算拍三张照片再顺着河边慢慢走回家"
        let prompt = PromptProgress(script: line + "。")
        let abandoned = timedHan("我们打算拍三张照片", at: 1000)
        let complete = timedHan(line, at: 4000)
        XCTAssertEqual(prompt.mandarinRetakeEvidence(in: abandoned + complete).retakes.count, 1)

        let deliberateChange = timedHan("我们打算拍两张照片", at: 1000)
        XCTAssertTrue(prompt.mandarinRetakeEvidence(in: deliberateChange + complete).retakes.isEmpty)
        let sharedOpening = PromptProgress(script: "我们打算拍三张照片。\n" + line + "。")
        XCTAssertTrue(sharedOpening.mandarinRetakeEvidence(in: abandoned + complete).retakes.isEmpty)
    }

    func testMissingMandarinOpeningNeedsAnIndependentReadOfTheEarlierAudio() throws {
        let line = "店员把刚出炉的面包摆上木架整条街都闻得到香味"
        let prompt = PromptProgress(script: line + "。")
        let incomplete = timedHan("把刚出炉的面包摆上木架这条街都闻得到香味", at: 1300)
        let repeatRead = timedHan(line, at: 6000)
        let evidence = prompt.mandarinRetakeEvidence(in: incomplete + repeatRead)
        XCTAssertTrue(evidence.retakes.isEmpty)
        let window = try XCTUnwrap(evidence.windows.first)
        XCTAssertNil(prompt.confirmMandarinRetake(window, in: incomplete))
        XCTAssertNil(prompt.confirmMandarinRetake(window, in: repeatRead))
        XCTAssertNotNil(prompt.confirmMandarinRetake(window, in: timedHan(line, at: 1000)))
    }

    private func timedHan(_ text: String, at start: Int, openingDuration: Int = 150) -> [PromptProgress.TimedText] {
        text.enumerated().map { index, character in
            let time = index == 0 ? start : start + openingDuration + (index - 1) * 150
            let end = time + (index == 0 ? openingDuration : 150)
            return .init(text: String(character), span: .init(startMs: time, endMs: end))
        }
    }

    func testAcousticVerificationMovesLateASROnsetBackBeforeSpeech() {
        let first = "We will cover three simple steps."
        let second = "Bright lanterns fill the crowded square."
        var progress = PromptProgress(script: first + "\n\n" + second)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say(first, at: 100, wordMs: 200, progress: &progress, planner: &planner)
        say(second, at: 1700, wordMs: 200, progress: &progress, planner: &planner)
        say(first, at: 3650, wordMs: 200, progress: &progress, planner: &planner)
        let proposed = planner.finish(durationMs: 5400)
        let quiet = AcousticBoundaries(quiet: [
            .init(startMs: 0, endMs: 100), .init(startMs: 1240, endMs: 1670),
            .init(startMs: 3000, endMs: 3390), .init(startMs: 4850, endMs: 5400)
        ], durationMs: 5400)
        let verified = proposed.verifyingSplices(with: quiet)
        XCTAssertEqual(verified.segments[0].replacement?.renditions.first?.startMs, 3345)
        XCTAssertEqual(verified.retained.first?.startMs, 3345)
        XCTAssertEqual(verified.appliedCutCount, 1)
        XCTAssertEqual(proposed.verifyingSplices(with: nil).retained, [.init(startMs: 0, endMs: 5400)])
    }

    func testFileReviewRecoversOnlyTheSameParagraphRetakeAfterALiveMiss() {
        let first = "We will cover three simple steps."
        let second = "Bright lanterns fill the crowded square."
        let script = first + "\n\n" + second
        func plan(firstRead: String, replayAt: Int) -> SegmentTimeline {
            var progress = PromptProgress(script: script)
            var planner = SegmentTimeline.Planner(cues: progress.cues)
            say(firstRead, at: 100, wordMs: 200, progress: &progress, planner: &planner)
            say(second, at: 2000, wordMs: 200, progress: &progress, planner: &planner)
            say(first, at: replayAt, wordMs: 200, progress: &progress, planner: &planner)
            return planner.finish(durationMs: 6900)
        }

        let quiet = AcousticBoundaries(quiet: [
            .init(startMs: 0, endMs: 100), .init(startMs: 1240, endMs: 1960),
            .init(startMs: 3270, endMs: 3990), .init(startMs: 5210, endMs: 5680),
            .init(startMs: 6820, endMs: 6900)
        ], durationMs: 6900)
        let live = plan(firstRead: "We will cover three simple", replayAt: 4050)
        let source = plan(firstRead: first, replayAt: 4090).verifyingSplices(with: quiet)
        XCTAssertTrue(live.needsParagraphReview)
        XCTAssertNil(live.segments[0].replacement)
        let recovered = live.incorporatingVerifiedParagraphs(from: source)
        XCTAssertEqual(recovered.retained.first?.startMs, 3945)
        XCTAssertFalse(recovered.needsParagraphReview)
        let unrelated = plan(firstRead: first, replayAt: 5740).verifyingSplices(with: quiet)
        XCTAssertNotNil(unrelated.segments[0].replacement)
        XCTAssertEqual(live.incorporatingVerifiedParagraphs(from: unrelated).retained, live.retained)
    }

    func testVerifiedClockAloneDoesNotMakeAnUnclearSpliceSafe() {
        var progress = PromptProgress(script: "Today we are testing the narration recorder.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are testing the narration", at: 100, wordMs: 200, progress: &progress, planner: &planner)
        say("the narration recorder.", at: 1500, wordMs: 200, progress: &progress, planner: &planner)
        let proposed = planner.finish(durationMs: 2300)
        XCTAssertEqual(proposed.appliedCutCount, 1)
        let quiet = AcousticBoundaries(quiet: [.init(startMs: 1300, endMs: 1500)], durationMs: 2300)
        let verified = proposed.verifyingSplices(with: quiet)
        XCTAssertEqual(verified.retained, [.init(startMs: 0, endMs: 2300)])
    }

    private func say(_ text: String, at start: Int, wordMs: Int = 100, progress: inout PromptProgress, planner: inout SegmentTimeline.Planner) {
        let timing = text.components(separatedBy: " ").enumerated().map { index, word in
            let time = start + index * wordMs
            return PromptProgress.TimedText(text: index == 0 ? word : " " + word, span: .init(startMs: time, endMs: time + wordMs))
        }
        progress.receive(text, isFinal: true, timing: timing)
        _ = planner.consume(progress.events)
    }
}
