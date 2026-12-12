
@main struct Regression {
    @MainActor static func main() async throws {
        for path in CommandLine.arguments.dropFirst() {
            try await RecorderModel().replay(URL(fileURLWithPath: path, isDirectory: true))
        }
    }
}

extension RecorderModel {
    func replay(_ folder: URL) async throws {
        let name = folder.lastPathComponent
        let script = try String(contentsOf: folder.appendingPathComponent("script.txt"), encoding: .utf8)
        let input = folder.appendingPathComponent("original.wav")
        let request = RecordingRequest(requestId: UUID().uuidString, title: name, mode: .audio, text: script)
        let current = try SessionStore.prepare(request: request, workspace: folder)
        let id = UUID().uuidString.lowercased()
        let final = try current.makeTakeURL(id: id, mode: .audio)
        let directory = final.deletingLastPathComponent()
        let temporary = directory.appendingPathComponent("capture-test.wav")
        try FileManager.default.copyItem(at: input, to: temporary)
        let duration = Int(try await AVURLAsset(url: input).load(.duration).seconds * 1000)
        let progress = PromptProgress(script: script)
        let journal = SegmentJournal(directory: directory, cues: progress.cues)
        let take = ActiveTake(id: id, store: current, mode: .audio, script: script,
                              temporary: temporary, final: final, journal: journal)
        activeTake = take
        phase = .recording
        matcher = SpeechMatcher(progress)
        latestSnapshot = ReadingSnapshot(progress)
        promptAudioHistory = take.history
        let audio = try await PromptSpeech.sourceAudio(at: input)
        try await PromptSpeech.run(locale: take.locale, audio: audio.map { await take.history.retain($0) }) { update in
            await self.receivePrompt(update, takeID: id)
        }
        await endingReviewTask?.value
        let reached = readingSnapshot?.read.count ?? 0
        print(name, "followed", reached, "of", progress.cues.count)
        guard reached == progress.cues.count else { throw RecorderError.invalidTake("Incomplete follow: " + name) }

        let (job, lease) = try current.beginFinalization(
            id: id, capture: temporary, mode: .audio, durationMs: duration, script: script, hasSourceTiming: true
        )
        defer { withExtendedLifetime(lease) {} }
        _ = try current.finalizeOriginal(job)
        let (timeline, analysis) = try await Self.analyze(take, job: job, recovering: false)
        try await Self.export(take, timeline: timeline, analysis: analysis)
        guard let result = try current.editedTake(id: id) else { throw RecorderError.invalidTake(name) }
        let output = folder.appendingPathComponent("Edited.wav")
        try FileManager.default.copyItem(at: current.directory.appendingPathComponent(result.media), to: output)
        for (original, copy) in [(analysis.timelineName, "timeline.json"), ("playback-transcript.jsonl", "captions.jsonl")] {
            try FileManager.default.copyItem(at: directory.appendingPathComponent(original),
                                             to: folder.appendingPathComponent(copy))
        }
        let stream = try await PromptSpeech.sourceAudio(at: output)
        var lines: [String] = []
        try await PromptSpeech.run(locale: take.locale, audio: stream, reviewingFile: true) { update in
            if case let .transcript(text, true, _) = update { lines.append(text) }
        }
        try lines.joined(separator: "\n").write(to: folder.appendingPathComponent("recheck.txt"),
                                                atomically: true, encoding: .utf8)
        print(name, result.durationMs, "ms", lines.joined())
    }
}
