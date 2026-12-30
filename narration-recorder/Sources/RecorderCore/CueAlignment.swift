import CRapidFuzz

/// Scores a short, ordered transcript window against the start of a script cue.
struct CueAlignment: Sendable {
    private static let maximumWindow = 14
    private static let maximumEdits = 4
    private let ids: [String: UInt32]

    init(script: [[String]]) {
        var ids: [String: UInt32] = [:]
        for word in script.joined() {
            let key = Self.key(word)
            if ids[key] == nil { ids[key] = UInt32(ids.count + 1) }
        }
        self.ids = ids
    }

    /// The matching key can normalize alternative spellings without changing the displayed transcript.
    static func key(_ word: String) -> String {
        switch word {
        case "harbour": "harbor"
        case "colour": "color"
        case "centre": "center"
        case "favour": "favor"
        case "neighbour": "neighbor"
        case "theatre": "theater"
        default: word
        }
    }

    /// Exact match lengths elsewhere are scored on the same scale.
    static func exactScore(_ length: Int) -> Int { length * 4 }

    func score(expected: [String], spoken: [String], minimumMatches: Int) -> Int? {
        let expected = expected.prefix(Self.maximumWindow).map { ids[Self.key($0), default: 0] }
        let spoken = spoken.prefix(Self.maximumWindow + 2).map { ids[Self.key($0), default: 0] }
        let end = min(expected.count, spoken.count + 2)
        guard spoken.count >= minimumMatches, end >= minimumMatches else { return nil }

        var best: Int?
        for referenceCount in minimumMatches...end {
            let lower = max(minimumMatches, referenceCount - 2)
            let upper = min(spoken.count, referenceCount + 2)
            guard lower <= upper else { continue }
            for spokenCount in lower...upper {
                let length = max(referenceCount, spokenCount)
                let budget = min(Self.maximumEdits, length - minimumMatches, length * 2 / 5)
                let edits = Int(narration_token_distance(
                    expected, Int32(referenceCount), spoken, Int32(spokenCount), Int32(budget)
                ))
                guard edits <= budget else { continue }
                let score = Self.exactScore(length - edits) - 2 * edits
                if score > (best ?? 0) { best = score }
            }
        }
        return best
    }
}
