/// Decides whether a continuous run of matched speech is being retried.
/// The original run remains intact until the new delivery covers the longest
/// attempt and continues into new script words.
enum RetryResolver {
    typealias Word = PromptProgress.Word

    enum RereadScope { case paragraph, sentence }

    struct RereadCandidate {
        let cue: Int
        let score: Int
        let required: Int
        let waits: Bool
        let scope: RereadScope?
    }

    /// Prefer the interrupted reading only when it beats every alternative.
    /// A tie between exact openings is never a confirmed historical retry.
    static func rank(
        _ candidates: [RereadCandidate], competing: Int, resumeScore: Int,
        resumeRequired: Int, isHan: Bool, approximate: () -> (cue: Int, scope: RereadScope)?
    ) -> (cue: Int?, scope: RereadScope?, resume: Bool, wait: Bool, verifiedOpening: Bool, possibleCue: Int?) {
        let bestScore = candidates.map(\.score).max() ?? 0
        if resumeScore >= resumeRequired, resumeScore > max(bestScore, competing) {
            return (nil, nil, true, false, true, nil)
        }
        let winners = candidates.filter { $0.score == bestScore }
        if let best = winners.first, winners.count == 1, best.score >= best.required,
           best.score > max(competing, resumeScore) {
            return (best.cue, best.scope, false, false, true, nil)
        }
        if let match = approximate() {
            return (match.cue, match.scope, false, false, false, nil)
        }
        let waiting = candidates.filter { $0.waits && $0.score >= competing }
        let possible: Int?
        if winners.count == 1, let winner = winners.first, winner.waits,
           winner.score >= (isHan ? 4 : 3), winner.score > max(competing, resumeScore) {
            possible = winner.cue
        } else {
            possible = nil
        }
        return (nil, nil, false, !waiting.isEmpty, false, possible)
    }

    enum Decision: Equatable {
        case none
        case tentative
        case confirmed(start: Int, reached: Int)
        case completed(start: Int, skipped: Int)
        case emphasis(count: Int)
    }

    private static let resets = [
        ["sorry", "start", "again"], ["sorry", "start", "over"], ["let", "me", "start", "again"],
        ["start", "again"], ["start", "over"], ["try", "again"],
        ["哎", "呀", "不", "对", "重", "新", "来"], ["不", "对", "重", "新", "来"],
        ["对", "不", "起", "重", "来"], ["不", "好", "意", "思", "重", "来"],
        ["重", "来", "1", "遍"], ["重", "来"], ["重", "新", "来"], ["重", "新", "读"], ["重", "读"]
    ]

    // Only skip a closed set of reset remarks. Commentary between two matching
    // phrases must never be treated as part of the abandoned attempt.
    private static func reset(in speech: ArraySlice<Word>) -> Int? {
        guard let first = speech.first else { return 0 }
        let filler = ["um", "uh", "嗯", "呃"].contains(first.key) ? 1 : 0
        let rest = speech.dropFirst(filler)
        guard let head = rest.first else { return nil }
        var partial = false
        for reset in resets where reset.first == head.key {
            guard zip(reset, rest).allSatisfy({ $0 == $1.key }) else { continue }
            if rest.count >= reset.count { return filler + reset.count }
            partial = true
        }
        return partial ? nil : 0
    }

    static func local(expected: [Word], offset: Int, recent: [Word], speech: ArraySlice<Word>) -> Decision {
        guard !recent.isEmpty, let last = recent.last, !speech.isEmpty else { return .none }
        guard let lead = reset(in: speech) else { return .tentative }
        let incoming = speech.dropFirst(lead)
        guard let first = incoming.first else { return .tentative }
        for start in (offset - recent.count)..<offset where expected[start].key == first.key {
            let length = offset - start
            var longest = length
            var skipped = lead
            var explicit = lead > 0
            var grew = false
            while true {
                let attempt = speech.dropFirst(skipped)
                let matched = zip(expected[start...], attempt).prefix { $0.key == $1.key }.count
                let tail = attempt.dropFirst(matched)
                if tail.isEmpty && matched <= longest {
                    if explicit && matched >= 2 {
                        return .confirmed(start: start, reached: start + matched)
                    }
                    return .tentative
                }
                if !tail.isEmpty, start + matched < expected.count {
                    guard let remark = reset(in: tail) else { return .tentative }
                    let next = tail.dropFirst(remark)
                    if next.isEmpty { return .tentative }
                    if next.first?.key == first.key, matched > 0 {
                        grew = grew || matched > longest
                        longest = max(longest, matched)
                        explicit = explicit || remark > 0
                        skipped += matched + remark
                        continue
                    }
                }
                guard matched > longest else { break }
                // A one-word echo needs corroboration by a growing chain.
                if length == 1 && !explicit && !grew && matched == 2 &&
                   tail.isEmpty && start + matched < expected.count { return .tentative }
                let unfinished = ["a", "an", "the", "im", "my", "our"]
                    .contains(first.key) || ["to", "are", "will", "we", "well", "the", "a", "们", "要", "在"].contains(last.key)
                guard explicit || grew || (length >= 2 && (unfinished || last.trailsOff)) else {
                    return .emphasis(count: length)
                }
                return .completed(start: start, skipped: skipped)
            }
        }
        return .none
    }
}
