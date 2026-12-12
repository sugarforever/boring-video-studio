/// Per-take presentation state. Never feed display-only progress back to alignment or editing.
public struct ReadingSnapshot: Sendable {
    public private(set) var revision = 0
    public private(set) var alignment: PromptProgress
    public private(set) var read: Set<Int>
    public private(set) var current: Int
    private var activeCount: Int

    public init(_ progress: PromptProgress) {
        alignment = progress
        read = progress.read
        current = progress.current
        activeCount = progress.reachedWords(in: current).count
    }

    public func reachedWords(in cue: Int) -> Set<Int> {
        guard alignment.cues.indices.contains(cue) else { return [] }
        if read.contains(cue) { return Set(alignment.cues[cue].wordRanges.indices) }
        if cue == current { return Set(0..<activeCount) }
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
        // Reset only on entering/leaving a different reading attempt.
        let changedAttempt = next.retakeCount != alignment.retakeCount ||
            next.retakeCue != alignment.retakeCue ||
            next.isRereadingEarlierParagraph != alignment.isRereadingEarlierParagraph
        if changedAttempt {
            read = next.read
            current = next.current
            activeCount = 0
        } else {
            guard next.current >= current else { return }
            read.formUnion(next.read)
            if next.current > current {
                current = next.current
                activeCount = 0
            }
        }
        activeCount = max(activeCount, next.reachedWords(in: current).count)
        alignment = next
    }
}
