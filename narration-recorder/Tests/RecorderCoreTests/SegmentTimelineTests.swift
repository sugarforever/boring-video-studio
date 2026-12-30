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
        XCTAssertEqual(timeline.segments[0].readings?.last?.decision, .incomplete)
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

    func testContinuousPhraseCanJoinInsideMatchingWordsOnlyWithAcousticSupport() {
        var progress = PromptProgress(script: "We can now listen to the finished recording.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("We can now listen to the finished", at: 1000, wordMs: 200, progress: &progress, planner: &planner)
        say("the finished recording", at: 3300, wordMs: 200, progress: &progress, planner: &planner)
        let plan = planner.finish(durationMs: 4200)
        let pause = PromptProgress.CaptureSpan(startMs: 2410, endMs: 3300)
        let first = PromptProgress.CaptureSpan(startMs: 2180, endMs: 2220)
        let second = PromptProgress.CaptureSpan(startMs: 3480, endMs: 3520)
        func cuts(_ quiet: [PromptProgress.CaptureSpan]) -> [PromptProgress.CaptureSpan] {
            plan.verifyingSplices(with: .init(quiet: quiet, durationMs: 4200)).proposedCuts
        }
        XCTAssertEqual(cuts([pause, first, second]), [.init(startMs: 2200, endMs: 3500)])
        XCTAssertTrue(cuts([pause, first]).isEmpty)
        XCTAssertTrue(cuts([first, second]).isEmpty)
    }

    func testCaptionKeepsSpeechAfterLeadingSilenceAndRejectsRemovedTails() throws {
        let json = """
        {"schemaVersion":2,"segments":[],"timingVerified":true,"durationMs":31000,
         "captionSilences":[{"startMs":4720,"endMs":5800},{"startMs":8390,"endMs":8480},
                              {"startMs":10900,"endMs":12550},{"startMs":18500,"endMs":20070},
                              {"startMs":21000,"endMs":21400},{"startMs":29480,"endMs":30250}],
         "retained":[{"startMs":20025,"endMs":24785},{"startMs":4765,"endMs":4980},
                     {"startMs":5540,"endMs":8435},{"startMs":12505,"endMs":14885},
                     {"startMs":29000,"endMs":29500},{"startMs":30200,"endMs":31000}]}
        """
        let plan = try JSONDecoder().decode(SegmentTimeline.self, from: Data(json.utf8))
        let source = """
        {"text":"recording Heavy Bright Bright We 我","timing":[
        {"text":"recording ","span":{"startMs":4220,"endMs":4940}},
        {"text":"Heavy ","span":{"startMs":5000,"endMs":6260}},
        {"text":"Bright ","span":{"startMs":8300,"endMs":8840}},
        {"text":"Bright ","span":{"startMs":11660,"endMs":12920}},
        {"text":"We ","span":{"startMs":19160,"endMs":20420}},
        {"text":"场","span":{"startMs":20980,"endMs":21100}},
        {"text":"我","span":{"startMs":29460,"endMs":30375}}]}
        """.replacingOccurrences(of: "\n", with: "")
        let output = try plan.playbackTranscript(from: Data(source.utf8), durationMs: 12000)
        let texts = try output.split(separator: 10).map {
            try XCTUnwrap((JSONSerialization.jsonObject(with: Data($0)) as? [String: Any])?["text"] as? String)
        }
        XCTAssertEqual(texts.joined(), "We 场Heavy Bright 我")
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

    func testAdjacentMandarinCutsCanExtendAnExistingGap() throws {
        let prompt = PromptProgress(script: "清晨的渡船刚靠岸。")
        var planner = SegmentTimeline.Planner(cues: prompt.cues)
        let live = planner.finish(durationMs: 6500)
        let transcript = [500, 2500, 4500].flatMap { timedHan("清晨的渡船刚靠岸", at: $0) }
        let retakes = prompt.mandarinRetakeEvidence(in: transcript).retakes
        XCTAssertEqual(retakes.count, 2)
        let quiet = AcousticBoundaries(quiet: [
            .init(startMs: 0, endMs: 500), .init(startMs: 1700, endMs: 2500),
            .init(startMs: 3700, endMs: 4500), .init(startMs: 5700, endMs: 6500)
        ], durationMs: 6500)
        let first = live.incorporatingMandarinRetakes([try XCTUnwrap(retakes.first)], boundaries: quiet)
        let both = first.incorporatingMandarinRetakes([try XCTUnwrap(retakes.last)], boundaries: quiet)
        XCTAssertEqual(first.appliedCutCount, both.appliedCutCount)
        XCTAssertEqual(both.proposedCuts.count, 2)
        XCTAssertEqual(both.retained.last?.startMs, 4455)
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

    func testReviewReconcilesRepeatedEndingAcrossRecognitionPasses() {
        let prompt = PromptProgress(script: "雨刚停，我沿着路灯一路走到街角的小剧场。")
        let abandoned = timedHan("鱼缸停我沿着路灯一路走到", at: 1000)
        let live = abandoned + timedHan("鱼缸停我沿着路灯一路走到街角的小剧场", at: 4000)
            + timedHan("与钢琴我沿着路灯一路走到街角的小剧场", at: 8000)
        let source = abandoned + timedHan("雨缸停我沿着路灯一路走到街角的小区场", at: 4050)
            + timedHan("与钢琴我沿着路灯一路走到街角的小区场", at: 8050)
        XCTAssertTrue(prompt.mandarinRetakeEvidence(in: source).retakes.isEmpty)
        let result = MandarinReviewConsensus.reconcile(source: source, live: live, prompt: prompt)
        XCTAssertEqual(result.map(\.span), source.map(\.span))
        XCTAssertEqual(prompt.mandarinRetakeEvidence(in: result).retakes.count, 2)
        XCTAssertEqual(result.filter { $0.text == "剧" }.count, 2)

        for uncertain in [timedHan("我沿着路灯一路走到街角的小区场", at: 12000),
                          timedHan("与钢琴我沿着路灯一路走到街角的大区场", at: 8050),
                          timedHan("与钢琴我沿着路灯一路走到街角的小三场", at: 8050)] {
            XCTAssertEqual(MandarinReviewConsensus.reconcile(source: uncertain, live: live, prompt: prompt), uncertain)
        }
        XCTAssertEqual(MandarinReviewConsensus.reconcile(source: source, live: [], prompt: prompt), source)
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

    func testBookstoreAbandonedStartsAndRestartedEnding() {
        let prompt = PromptProgress(script: """
        靠墙的书架上，摆着三本蓝色封面的旅行日记。
        我把车票放回原来的位置，买下这本书，沿着河边慢慢走回家。
        """)
        let first = timedHan("靠墙的书桌上摆着三本蓝色封面的", at: 1000)
        let retry = timedHan("靠墙的书架上摆着三本蓝色封面的旅行日记", at: 4000)
        let fragment = timedHan("我把车票放回原来的", at: 8000)
        let full = timedHan("我把车票放回原来的位置买下这本书沿着河边慢慢走回家", at: 10000)
        let ending = timedHan("买下这本书沿着河边慢慢走回家", at: 15000)
        let edits = prompt.mandarinRetakeEvidence(in: first + retry + fragment + full + ending).retakes
        XCTAssertEqual(edits.map { $0.previous.opening.startMs }, [1000, 8000, 11650])
        XCTAssertEqual(edits.map { $0.repeatRead.opening.startMs }, [4000, 10000, 15000])
        let changed = timedHan("靠墙的书架上摆着两本蓝色封面的", at: 1000)
        XCTAssertTrue(prompt.mandarinRetakeEvidence(in: changed + retry).retakes.isEmpty)
        let scripted = PromptProgress(script: "我把车票放回原来的位置，买下这本书，沿着河边慢慢走回家。买下这本书，沿着河边慢慢走回家。")
        XCTAssertTrue(scripted.mandarinRetakeEvidence(in: full + ending).retakes.isEmpty)
    }

    func testLateAbandonedStartRequiresClearanceFromPriorWord() {
        let prompt = PromptProgress(script: "我把车票放回原来的位置，买下这本书，沿着河边慢慢走回家。")
        let fragment = timedHan("我把车票放回原来的", at: 2000)
        let full = timedHan("我把车票放回原来的位置买下这本书沿着河边慢慢走回家", at: 4000)
        let boundaries = AcousticBoundaries(quiet: [
            .init(startMs: 1150, endMs: 1400), .init(startMs: 3350, endMs: 4000),
            .init(startMs: 7750, endMs: 8200)
        ], durationMs: 8200)
        func cuts(priorStart: Int) -> [PromptProgress.CaptureSpan] {
            let input = timedHan("上", at: priorStart) + fragment + full
            return prompt.mandarinRetakeEvidence(in: input).retakes.compactMap(boundaries.verifiedAdjacentRetake)
        }
        XCTAssertEqual(cuts(priorStart: 1000), [.init(startMs: 1355, endMs: 3955)])
        XCTAssertTrue(cuts(priorStart: 1300).isEmpty)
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

    func testChineseCrossParagraphRetakeExportsLatestVersionAndBothHalvesOfInterruptedParagraph() async throws {
        let first = "清晨的渡船刚靠岸，我在码头捡到蓝色的水杯。管理员把水杯放进失物招领箱。"
        let second = "镇上的面包店七点开门。店员把刚出炉的面包摆上木架。"
        let before = "傍晚山坡上的灯塔亮了起来。"
        let after = "我们沿着河边慢慢走回家，路过一座安静的石桥。"
        let revised = first.replacingOccurrences(of: "蓝色", with: "橙色")
        let script = [first, second, before + after].joined(separator: "\n\n")
        var progress = PromptProgress(script: script)
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        var quiet: [PromptProgress.CaptureSpan] = []
        var timing: [PromptProgress.TimedText] = []
        for (index, line) in [first, second, before, revised, after].enumerated() {
            let start = 500 + index * 2500
            quiet.append(.init(startMs: start - 500, endMs: start))
            var runs: [PromptProgress.TimedText] = []
            for (offset, char) in line.enumerated() {
                let left = start + offset * 2000 / line.count
                let right = start + (offset + 1) * 2000 / line.count
                runs.append(.init(text: String(char), span: .init(startMs: left, endMs: right)))
            }
            timing.append(contentsOf: runs)
            progress.receive(line, isFinal: true, timing: runs)
            _ = planner.consume(progress.events)
        }
        let duration = 13000
        quiet.append(.init(startMs: 12500, endMs: duration))
        let plan = planner.finish(durationMs: duration)
        let timeline = plan.verifyingSplices(with: AcousticBoundaries(quiet: quiet, durationMs: duration))
        XCTAssertEqual(timeline.segments[0].readings?.map(\.decision), [.original, .selected])
        XCTAssertEqual(timeline.segments[0].readings?.last?.interruptedCue, 5)
        XCTAssertEqual(timeline.segments[2].readings?.first?.source.count, 2)
        XCTAssertEqual(plan.verifyingSplices(with: nil).segments[0].readings?.last?.decision, .unsafeSplice)
        XCTAssertEqual(timeline.playbackMap, timeline.playbackIntervals)
        struct Packet: Codable {
            let text: String
            let timing: [PromptProgress.TimedText]
        }
        let source = try JSONEncoder().encode(Packet(text: timing.map(\.text).joined(), timing: timing))
        let transcript = try timeline.playbackTranscript(from: source, durationMs: duration)
        let packets = try transcript.split(separator: 10).map { try JSONDecoder().decode(Packet.self, from: Data($0)) }
        let text = packets.map(\.text).joined()
        XCTAssertEqual(text, revised + second + before + after)
        let spans = packets.flatMap(\.timing).compactMap(\.span)
        XCTAssertTrue(zip(spans, spans.dropFirst()).allSatisfy { $0.endMs <= $1.startMs })
        XCTAssertLessThanOrEqual(try XCTUnwrap(spans.last?.endMs), try XCTUnwrap(timeline.playbackMap?.last?.playback.endMs))

        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let original = folder.appendingPathComponent("original.wav")
        let output = folder.appendingPathComponent("edited.wav")
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1))
        let writer = try AVAudioFile(forWriting: original, settings: format.settings)
        let samples = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(duration * 16)))
        samples.frameLength = samples.frameCapacity
        let input = try XCTUnwrap(samples.floatChannelData).pointee
        for frame in 0..<Int(samples.frameLength) {
            let ms = frame / 16
            input[frame] = ms % 2500 < 500 ? 0 : Float(ms / 2500 + 1) / 8
        }
        try writer.write(from: samples)
        writer.close()
        let exported = try await EditedMedia.export(original: original, output: output, mode: .audio, timeline: timeline)
        XCTAssertEqual(exported, timeline.playbackMap?.last?.playback.endMs)
        let reader = try AVAudioFile(forReading: output)
        try reader.read(into: samples)
        let actual = try XCTUnwrap(samples.floatChannelData).pointee
        var clips: [Int] = []
        for frame in 0..<Int(samples.frameLength) where actual[frame] != 0 {
            let id = Int((actual[frame] * 8).rounded())
            if clips.last != id { clips.append(id) }
        }
        XCTAssertEqual(clips, [4, 2, 3, 5])
    }

    func testParagraphReviewUsesPlaybackClockAndRejectsCrossingNextOpening() throws {
        var progress = PromptProgress(script: "Today we are testing the recorder.\nTomorrow we will visit the museum.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        say("Today we are", at: 100, progress: &progress, planner: &planner)
        say("Today we are testing the recorder.", at: 1200, progress: &progress, planner: &planner)
        say("Tomorrow we will visit the museum.", at: 3000, progress: &progress, planner: &planner)
        let plan = planner.finish(durationMs: 4800)
        XCTAssertEqual(plan.paragraphRange(1), .init(startMs: 1980, endMs: 3780))
        XCTAssertNil(plan.removing(.init(startMs: 1900, endMs: 2200), inParagraph: 0))
        let edit = try XCTUnwrap(plan.removing(.init(startMs: 200, endMs: 600), inParagraph: 0))
        XCTAssertEqual(edit.retained, [.init(startMs: 0, endMs: 100), .init(startMs: 1120, endMs: 1220),
                                       .init(startMs: 1620, endMs: 4800)])
        XCTAssertEqual(edit.paragraphRange(1), .init(startMs: 1580, endMs: 3380))
        planner.invalidateTiming()
        XCTAssertNil(planner.finish(durationMs: 4800).paragraphRange(0))
    }

    func testParagraphPassCannotOverrideChangedAcoustics() throws {
        let progress = PromptProgress(script: "Today we are testing the recorder.")
        var planner = SegmentTimeline.Planner(cues: progress.cues)
        _ = planner.consume([
            .matched(cue: 0, word: 0, startMs: 100, endMs: 500),
            .retake(cue: 0, abandoned: true, restart: .init(startMs: 1200, endMs: 1300)),
            .matched(cue: 0, word: 0, startMs: 1200, endMs: 1300),
            .matched(cue: 0, word: 5, startMs: 1700, endMs: 1800),
            .completed(cue: 0, matchedEnding: true)
        ])
        let plan = planner.finish(durationMs: 5000)
        let sound = AcousticBoundaries(quiet: [.init(startMs: 0, endMs: 100),
                                               .init(startMs: 500, endMs: 1200)], durationMs: 5000)
        let verified = plan.verifyingSplices(with: sound)
        XCTAssertEqual(verified.appliedCutCount, 1)
        let pass = try XCTUnwrap(plan.paragraphPass(0, verified: verified, boundaries: sound))
        XCTAssertEqual(plan.verifyingSplices(with: sound, reusing: [0: pass]).retained, verified.retained)
        let noise = AcousticBoundaries(quiet: [], durationMs: 5000)
        XCTAssertEqual(plan.verifyingSplices(with: noise, reusing: [0: pass]).appliedCutCount, 0)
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
