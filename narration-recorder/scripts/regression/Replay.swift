
@main struct Regression {
    @MainActor static func main() async throws {
        for path in CommandLine.arguments.dropFirst() {
            let folder = URL(fileURLWithPath: path, isDirectory: true)
            if folder.lastPathComponent == "Ferry" {
                try await checkFerry(folder)
            } else {
                try await RecorderModel().replay(folder)
            }
        }
    }

    // This take ends mid-script. Check intermediate snapshots instead of expecting all cues.
    @MainActor static func checkFerry(_ folder: URL) async throws {
        struct Packet: Decodable {
            let text: String
            let timing: [PromptProgress.TimedText]
        }
        let script = try String(contentsOf: folder.appendingPathComponent("script.txt"), encoding: .utf8)
        let initial = PromptProgress(script: script)
        let packets = try Data(contentsOf: folder.appendingPathComponent("transcript.jsonl"))
            .split(separator: 10).map { try JSONDecoder().decode(Packet.self, from: Data($0)) }
        guard packets.count == 3 else { throw RecorderError.invalidTake("Missing Ferry packets") }
        let matcher = SpeechMatcher(initial)
        var snapshot = ReadingSnapshot(initial)
        let first = packets[0]
        let opening = await matcher.receive(first.text, isFinal: true, timing: first.timing)
        snapshot.update(opening, revision: 1)
        for partial in ["管理员把水", "管理员把水杯"] {
            guard let end = packets[1].text.range(of: partial)?.upperBound else {
                throw RecorderError.invalidTake("Missing Ferry anchor")
            }
            let p = await matcher.receive(String(packets[1].text[..<end]), isFinal: false, timing: [])
            snapshot.update(p, revision: snapshot.revision + 1)
            guard snapshot.reachedWords(in: 0).count == 21 else {
                throw RecorderError.invalidTake("Lost Ferry opening at " + partial)
            }
        }
        for packet in packets.dropFirst() {
            let p = await matcher.receive(packet.text, isFinal: true, timing: packet.timing)
            snapshot.update(p, revision: snapshot.revision + 1)
            guard p.reachedWords(in: 0).count == 21, snapshot.reachedWords(in: 0).count == 21,
                  p.retakeCount == 1 else { throw RecorderError.invalidTake("Ferry retry lost") }
        }
        let fresh = SpeechMatcher(initial)
        var screen = ReadingSnapshot(initial)
        var lostOpening = false
        let stream = try await PromptSpeech.sourceAudio(at: folder.appendingPathComponent("original.wav"))
        try await PromptSpeech.run(locale: Locale(identifier: "zh-CN"), audio: stream) { update in
            guard case let .transcript(text, final, timing) = update else { return }
            let p = await fresh.receive(text, isFinal: final, timing: timing)
            screen.update(p, revision: screen.revision + 1)
            if screen.current >= 1 && screen.reachedWords(in: 0).count != 21 { lostOpening = true }
        }
        let counts = initial.cues.indices.map { screen.reachedWords(in: $0).count }
        print("Ferry final highlights", counts)
        guard !lostOpening, counts.prefix(3).elementsEqual([21, 13, 10]), counts[3] >= 9 else {
            throw RecorderError.invalidTake("Ferry audio follow failed")
        }
        print("PASS Ferry: stored packets, incremental replay and fresh speech")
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
