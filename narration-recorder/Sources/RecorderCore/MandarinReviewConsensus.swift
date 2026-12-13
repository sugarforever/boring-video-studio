/// Reconcile a single disputed character near a repeated sentence ending.
/// File timestamps are immutable. This stage supplies evidence, never cuts.
public enum MandarinReviewConsensus {
    public typealias Run = PromptProgress.TimedText

    public static func reconcile(source: [Run], live: [Run], prompt: PromptProgress) -> [Run] {
        let repeats = prompt.mandarinRetakeEvidence(in: live).retakes
        let ends = Set(repeats.flatMap { [$0.previous.endMs, $0.repeatRead.endMs] })
        guard !ends.isEmpty else { return source }

        let length = 8
        let suffixes = Set(prompt.cues.compactMap { cue -> String? in
            guard cue.wordRanges.count >= length else { return nil }
            return cue.wordRanges.suffix(length).map { String(cue.text[$0]) }.joined()
        })
        var tail = ""
        var anchors: [(end: Int, text: [Character])] = []
        for run in live {
            tail.append(contentsOf: run.text.filter { $0.isLetter || $0.isNumber })
            tail = String(tail.suffix(length))
            if let end = run.span?.endMs, ends.contains(end), suffixes.contains(tail) {
                anchors.append((end, Array(tail)))
            }
        }

        var output = source
        var indices: [Int] = []
        var cursor = 0
        for (index, run) in source.enumerated() {
            guard run.text.contains(where: { $0.isLetter || $0.isNumber }) else { continue }
            guard run.text.count == 1, let span = run.span else {
                indices.removeAll()
                continue
            }
            indices.append(index)
            if indices.count > length { indices.removeFirst() }
            guard indices.count == length else { continue }
            while cursor < anchors.count && anchors[cursor].end < span.endMs - 150 { cursor += 1 }
            guard cursor < anchors.count, abs(anchors[cursor].end - span.endMs) <= 150 else { continue }
            let expected = anchors[cursor].text
            let differences = indices.indices.filter { source[indices[$0]].text.first != expected[$0] }
            guard differences.count == 1, let slot = differences.first, slot > 0, slot < length - 1 else { continue }
            let target = indices[slot]
            let original = source[target].text
            let replacement = String(expected[slot])
            guard [original, replacement].allSatisfy({
                $0.range(of: #"^\p{Han}$"#, options: .regularExpression) != nil && $0.first?.isNumber == false
            }) else { continue }
            output[target] = Run(text: replacement, span: source[target].span)
        }
        // The file pass can collapse a two-character word into one syllable.
        // Require an independently detected retry, overlapping timestamps,
        // exact context on both sides and a unique occurrence in the script.
        let scripts = prompt.cues.map { cue in cue.wordRanges.map { String(cue.text[$0]) }.joined() }
        var position = 0
        for (i, run) in live.enumerated() {
            guard let span = run.span, run.text.count == 2,
                  run.text.allSatisfy({ $0.isLetter && !$0.isNumber }),
                  repeats.contains(where: {
                      $0.repeatRead.opening.endMs <= span.startMs && span.endMs < $0.repeatRead.endMs
                  }) else { continue }
            while position < source.count, (source[position].span?.endMs ?? 0) <= span.startMs { position += 1 }
            guard position >= 4, position + 4 < source.count,
                  let file = source[position].span, file.startMs < span.endMs,
                  abs(file.endMs - span.endMs) <= 150, source[position].text.count == 1,
                  source[position].text.first?.isNumber == false,
                  source[position].text.range(of: #"^\p{Han}$"#, options: .regularExpression) != nil else { continue }
            let left = source[(position-4)..<position].map(\.text).joined()
            let right = source[(position+1)...(position+4)].map(\.text).joined()
            guard left.count == 4, right.count == 4,
                  live[max(0, i-4)..<i].map(\.text).joined().hasSuffix(left),
                  live.dropFirst(i+1).prefix(4).map(\.text).joined().hasPrefix(right),
                  scripts.filter({ $0.contains(left + run.text + right) }).count == 1 else { continue }
            output[position] = Run(text: run.text, span: file)
        }
        return output
    }
}
