import Foundation

/// Operates only on playback-clock runs. Neither input can supply discarded audio.
enum CaptionRecovery {
    typealias Run = PromptProgress.TimedText
    private struct Packet: Codable {
        let text: String
        let timing: [Run]
    }

    private static func key(_ text: String) -> String {
        CueAlignment.key(text.lowercased().filter { $0.isLetter || $0.isNumber })
    }

    static func recover(_ source: Data, live: Data, script: String) throws -> Data {
        func packets(_ bytes: Data) throws -> [Packet] {
            try bytes.split(separator: 10).map { try JSONDecoder().decode(Packet.self, from: Data($0)) }
        }
        let livePackets = try packets(live)
        let alternate = livePackets.flatMap(\.timing)
        let prompt = PromptProgress(script: script)
        let cues = prompt.cues.compactMap { cue -> [String]? in
            guard cue.wordRanges.count >= 4 else { return nil }
            return cue.wordRanges.map { key(String(cue.text[$0])) }
        }
        let openings = Dictionary(grouping: cues.map { Array($0.prefix(4)) }, by: { $0[0] })
        let sentences = Set(cues.map { $0.joined() })

        // Each mapped packet comes from one retained interval. Accept a whole
        // live sentence only inside an uncovered gap, never across a splice.
        // Match spelling separately from the original text and punctuation.
        var candidates = livePackets.filter { packet in
            let words = packet.timing.compactMap { run -> String? in
                guard run.span != nil else { return nil }
                let word = key(run.text)
                return word.isEmpty ? nil : word
            }
            return words.count >= 2 && sentences.contains(words.joined())
        }[...]
        var result = Data()
        var lastEnd = 0
        func fillGap(to end: Int) throws {
            while let packet = candidates.first, let first = packet.timing.first?.span, first.startMs < end {
                candidates.removeFirst()
                guard first.startMs >= lastEnd, let last = packet.timing.last(where: { $0.span != nil })?.span,
                      last.endMs <= end else { continue }
                try append(packet.timing)
                lastEnd = last.endMs
            }
        }
        func append(_ runs: [Run]) throws {
            guard !runs.isEmpty else { return }
            result.append(try JSONEncoder().encode(Packet(text: runs.map(\.text).joined(), timing: runs)))
            result.append(10)
        }
        var cursor = 0
        var prior = ""
        for packet in try packets(source) {
            var output: [Run] = []
            let runs = packet.timing
            if let first = runs.first?.span {
                try fillGap(to: first.startMs)
            }
            for (index, run) in runs.enumerated() {
                let current = key(run.text)
                guard let span = run.span, !current.isEmpty else { output.append(run); continue }
                while cursor < alternate.count && (alternate[cursor].span?.startMs ?? -1) < max(lastEnd, span.startMs - 1200) {
                    cursor += 1
                }
                // Restore one opening token only when both passes agree on the
                // following three tokens and the gap contains its live timestamp.
                if span.startMs > lastEnd, cursor < alternate.count,
                   let time = alternate[cursor].span, time.startMs < span.startMs,
                   time.endMs <= span.endMs + 120 {
                    let word = key(alternate[cursor].text)
                    let first = String(word.prefix(1))
                    let candidates = openings[word] ?? openings[first] ?? []
                    for cue in candidates where prior != cue[0] && current == cue[1] {
                        let prefix = cue.joined()
                        let next = runs[index...].prefix(6).map { key($0.text) }.joined()
                        let heard = alternate[cursor...].prefix(6).map { key($0.text) }.joined()
                        guard heard.hasPrefix(prefix), next.hasPrefix(cue.dropFirst().joined()),
                              word == cue[0] || word == cue[0] + current else { continue }
                        let end = min(time.endMs, span.startMs)
                        guard end - time.startMs >= 50, span.startMs - end <= 500 else { continue }
                        let text = word == cue[0] ? alternate[cursor].text : String(alternate[cursor].text.prefix(1))
                        output.append(Run(text: text, span: .init(startMs: time.startMs, endMs: end)))
                        break
                    }
                }
                output.append(run)
                lastEnd = span.endMs
                prior = current
            }
            try append(output)
            lastEnd = runs.last(where: { $0.span != nil })?.span?.endMs ?? lastEnd
        }
        try fillGap(to: .max)
        return result
    }
}
