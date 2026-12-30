/// Per-take presentation state. Never feed display-only progress back to alignment or editing.
public struct ReadingSnapshot: Sendable {
    public private(set) var revision = 0
    public private(set) var alignment: PromptProgress
    public private(set) var read: Set<Int>
    public private(set) var current: Int
    // Keep partial highlights when another paragraph temporarily takes focus.
    private var partial: [Int: Int] = [:]
    private var phraseStart: Int?

    public init(_ progress: PromptProgress) {
        alignment = progress
        read = progress.read
        current = progress.current
        phraseStart = progress.confirmedPhraseEnd == nil ? nil : progress.firstRetakeWordInUpdate
        partial[current] = progress.confirmedPhraseEnd ?? progress.reachedWords(in: current).count
    }

    public func reachedWords(in cue: Int) -> Set<Int> {
        guard alignment.cues.indices.contains(cue) else { return [] }
        if read.contains(cue) { return Set(alignment.cues[cue].wordRanges.indices) }
        if let count = partial[cue] { return Set(0..<count) }
        return alignment.reachedWords(in: cue)
    }

    // A review supplements a specific occurrence. It must not supersede an
    // in-flight recognition packet or advance the transcript sequence.
    public mutating func confirmEnding(_ review: PromptProgress.EndingReview,
                                       with transcript: [PromptProgress.TimedText]) -> Bool {
        alignment.confirmEnding(review, with: transcript)
    }

    public mutating func update(_ next: PromptProgress, revision: Int) {
        guard revision > self.revision else { return }
        self.revision = revision
        // Provisional packets replay the same restart from the last final packet.
        // Clear its scope once, never on a shorter revision of the same attempt.
        let historicalChange = next.isRereadingEarlierParagraph != alignment.isRereadingEarlierParagraph
        let restart = next.retakeCount > alignment.retakeCount ||
            (next.retakeCount == alignment.retakeCount && next.retakeCue != alignment.retakeCue)
        let start = next.confirmedPhraseEnd == nil ? nil : next.firstRetakeWordInUpdate
        // A shorter replay can lose the tail that already completed this retry.
        if start != nil, next.retakeCount < alignment.retakeCount { return }
        let newPhrase = start != nil && (start != phraseStart || current != next.current)
        guard restart || historicalChange || newPhrase || next.current >= current else { return }

        if restart || historicalChange, let cue = next.firstRetakeCueInUpdate {
            var end = cue + 1
            for event in next.events {
                switch event {
                case let .historicalRetake(index, _, wholeParagraph, _) where index == cue && wholeParagraph:
                    while end < next.cues.count && !next.cues[end].startsParagraph { end += 1 }
                case let .retake(index, _, _) where index == cue:
                    end = max(end, min(current + 1, next.cues.count))
                default: break
                }
            }
            for index in cue..<end {
                read.remove(index)
                partial.removeValue(forKey: index)
            }
        }
        read.formUnion(next.read)
        let waitingForPhrase = phraseStart != nil && next.current == current &&
            !restart && !historicalChange && (next.possibleRetakeCue == current || next.events.isEmpty)
        current = next.current
        if let end = next.confirmedPhraseEnd, let start {
            // The aligner keeps the original spoken words until coverage is
            // complete. Limit the visible fill to the replacement's frontier.
            read.remove(current)
            partial[current] = max(newPhrase ? start : partial[current, default: start], end)
            phraseStart = start
        } else if !waitingForPhrase {
            phraseStart = nil
            if !read.contains(current) {
                partial[current] = max(partial[current, default: 0], next.reachedWords(in: current).count)
            }
        }
        alignment = next
    }
}
