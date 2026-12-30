/// Finds forward anchors without deciding whether a take should be edited.
/// Indices refer to normalized script tokens and to the caller's speech slice.
struct SpeechLocator: Sendable {
    struct Anchor: Equatable, Sendable {
        let cue: Int
        let words: Range<Int>
        let speech: Range<Int>
        let startMs: Int?
        let endMs: Int?
    }

    enum Match {
        case unique(Anchor), ambiguous, none
    }

    private let script: [[String]]
    private let openings: [String: [Int]]

    init(script: [[String]]) {
        self.script = script
        openings = Dictionary(grouping: script.indices.filter { !script[$0].isEmpty }) { script[$0][0] }
    }

    /// Keep a shared opening unresolved until speech distinguishes the passages.
    /// After an aside the interrupted word competes with new sentence openings.
    func anchor(
        in cues: Range<Int>, continuation: (cue: Int, word: Int)?,
        speech: ArraySlice<PromptProgress.Word>
    ) -> Match {
        guard let first = speech.first, speech.count >= 3 else { return .none }
        var best: Anchor?
        var tied = false
        func consider(_ cue: Int, from word: Int, minimum: Int) {
            let expected = script[cue].dropFirst(word)
            let required = min(minimum, expected.count)
            guard required >= 3, speech.count >= required else { return }
            let count = zip(expected, speech).prefix { $0 == $1.key }.count
            guard count >= required, count >= (best?.words.count ?? 0) else { return }
            tied = count == best?.words.count
            let matched = speech.prefix(count)
            best = Anchor(cue: cue, words: word..<(word + count), speech: matched.indices,
                          startMs: first.startSpan?.startMs, endMs: matched.last?.endMs)
        }
        if let continuation, continuation.word > 0 {
            consider(continuation.cue, from: continuation.word, minimum: first.isHan ? 6 : 4)
        }
        for cue in openings[first.key, default: []] where cues.contains(cue) {
            consider(cue, from: 0, minimum: 6)
        }
        if tied { return .ambiguous }
        return best.map(Match.unique) ?? .none
    }
}
