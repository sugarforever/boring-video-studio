import Foundation
import NaturalLanguage

/// Aligns the transcript with the manuscript. Reports stable alignment events for the edit timeline.
public struct PromptProgress: Sendable {
    public struct CaptureSpan: Codable, Equatable, Sendable {
        public let startMs: Int
        public let endMs: Int

        public init(startMs: Int, endMs: Int) {
            self.startMs = startMs
            self.endMs = endMs
        }
    }

    public struct TimedText: Codable, Equatable, Sendable {
        public let text: String
        public let span: CaptureSpan?

        public init(text: String, span: CaptureSpan?) {
            self.text = text
            self.span = span
        }
    }

    public enum Event: Sendable {
        case matched(cue: Int, word: Int, startMs: Int?, endMs: Int?)
        case changed(cue: Int)
        case retake(cue: Int, abandoned: Bool, restart: CaptureSpan?)
        case phraseRetake(cue: Int, previous: CaptureSpan, restart: CaptureSpan, firstWordEnd: Int? = nil)
        case historicalRetake(cue: Int, interrupted: Int, wholeParagraph: Bool, verifiedOpening: Bool)
        case abandonedHistoricalRetake(cue: Int)
        case completed(cue: Int, matchedEnding: Bool)
    }

    public struct Cue: Sendable, Equatable {
        public let text: String
        public let startsParagraph: Bool
        public let wordRanges: [Range<String.Index>]
    }

    public struct Change: Sendable, Equatable {
        public let range: Range<String.Index>
        public let original: String
        public let spoken: String
        public let requiresReview: Bool
    }

    public struct EndingReview: Sendable, Equatable {
        public let audio: CaptureSpan
        fileprivate let cue: Int
        fileprivate let word: Int
        fileprivate let expected: [String]
        fileprivate let lastMatchedEnd: Int
        fileprivate let nextCueStart: Int
    }

    public struct CueState: Sendable, Equatable {
        public fileprivate(set) var spoken: Set<Int> = []
        public fileprivate(set) var contextual: Set<Int> = []
        public fileprivate(set) var changes: [Change] = []
        fileprivate var endingReview: EndingReview?
    }

    public let cues: [Cue]
    public private(set) var events: [Event] = []
    public private(set) var endingReviews: [EndingReview] = []
    public private(set) var current = 0
    public private(set) var read: Set<Int> = []
    public private(set) var states: [CueState]
    public private(set) var retakeCount = 0
    public private(set) var retakeCue: Int?
    public private(set) var firstRetakeCueInUpdate: Int?
    public private(set) var firstRetakeWordInUpdate: Int?
    /// Exclusive word index of an explicit, still incomplete restart.
    /// Presentation can rewind here without discarding the prior attempt.
    public private(set) var confirmedPhraseEnd: Int?
    public private(set) var possibleRetakeCue: Int?
    public private(set) var unalignedSpeech: String?

    struct Word: Sendable {
        let text: String
        let key: String
        let isHan: Bool
        let isZeroClockMinutes: Bool
        let endsSentence: Bool
        let trailsOff: Bool
        let startSpan: CaptureSpan?
        let endMs: Int?
        let range: Range<String.Index>
    }

    // Keep Latin-script words intact and align Han characters as they arrive.
    private static let wordsPattern = try! NSRegularExpression(
        pattern: #"\p{Han}|(?:(?!\p{Han})[\p{L}\p{M}\p{N}])+(?:['’](?:(?!\p{Han})[\p{L}\p{M}\p{N}])+)*"#
    )
    private static let numberKeys = [
        "zero": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
        "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10",
        "零": "0", "一": "1", "二": "2", "两": "2", "三": "3", "四": "4", "五": "5",
        "六": "6", "七": "7", "八": "8", "九": "9", "十": "10"
    ]

    private let words: [[Word]]
    private struct SuspendedReading: Sendable {
        let cue: Int
        let offset: Int
        let rereadRange: Range<Int>
        let priorStates: [CueState]
        let priorRead: [Int]
        let priorRecentMatches: [Word]
    }

    private let paragraphForCue: [Int]
    private let paragraphs: [Range<Int>]
    private let openings: [[Word]]
    private let anchorsByFirstWord: [String: [Int]]
    private let sentenceAnchors: [String: [Int]]
    private let locator: SpeechLocator
    private let alignment: CueAlignment
    private let alignmentIndex: [String: [Int]]
    private var suspended: SuspendedReading?
    public var isRereadingEarlierParagraph: Bool { suspended != nil }
    public var readingParagraph: Int? {
        guard !cues.isEmpty else { return nil }
        return paragraphForCue[min(current, cues.count - 1)] + 1
    }

    public var resumeParagraph: Int? {
        guard let suspended, paragraphForCue.indices.contains(suspended.cue) else { return nil }
        return paragraphForCue[suspended.cue] + 1
    }

    public var paragraphCount: Int { paragraphs.count }

    private var offset = 0
    private var pending: ArraySlice<Word> = []
    private var unalignedUpdates = 0
    private var recentMatches: [Word] = []

    public init(script: String) {
        let tokenizer = NLTokenizer(unit: .sentence)
        let sentences = script.split(whereSeparator: \.isNewline).flatMap { line in
            let paragraph = String(line).trimmingCharacters(in: .whitespaces)
            tokenizer.string = paragraph
            let spokenSentences = tokenizer.tokens(for: paragraph.startIndex..<paragraph.endIndex).compactMap { range -> (String, [Word])? in
                let text = paragraph[range].trimmingCharacters(in: .whitespaces)
                let words = Self.tokenize(text)
                return words.isEmpty ? nil : (text, words)
            }
            return spokenSentences.enumerated().map { index, sentence in
                let (text, words) = sentence
                return (Cue(text: text, startsParagraph: index == 0, wordRanges: words.map(\.range)), words)
            }
        }
        cues = sentences.map(\.0)
        words = sentences.map(\.1)
        states = Array(repeating: CueState(), count: cues.count)
        let heads = sentences.indices.filter { sentences[$0].0.startsParagraph }
        let ranges = zip(heads, Array(heads.dropFirst()) + [sentences.count]).map { $0..<$1 }
        paragraphs = ranges
        paragraphForCue = ranges.enumerated().flatMap { index, range in range.map { _ in index } }
        let starts = ranges.map { range in Array(sentences[range].lazy.flatMap(\.1).prefix(18)) }
        openings = starts
        anchorsByFirstWord = Dictionary(grouping: starts.indices, by: { starts[$0][0].key })
        sentenceAnchors = Dictionary(grouping: sentences.indices.filter { !sentences[$0].0.startsParagraph }, by: {
            sentences[$0].1[0].key
        })
        let keys = sentences.map { $0.1.map(\.key) }
        locator = SpeechLocator(script: keys)
        alignment = CueAlignment(script: keys)
        var index: [String: [Int]] = [:]
        for (cue, words) in keys.enumerated() {
            for word in Set(words.prefix(14).map(CueAlignment.key)) {
                index[word, default: []].append(cue)
            }
        }
        alignmentIndex = index
    }

    /// Words the reading cursor has passed, including small gaps between
    /// matches. Used for display; only the recognizer-backed events drive edits.
    public func reachedWords(in cue: Int) -> Set<Int> {
        guard states.indices.contains(cue) else { return [] }
        let state = states[cue]
        guard let lastMatch = state.spoken.union(state.contextual).max() else { return [] }
        let last = read.contains(cue) ? words[cue].count - 1 : lastMatch
        return Set(0...last)
    }

    public mutating func receive(_ text: String, isFinal: Bool = false, timing: [TimedText] = []) {
        events.removeAll(keepingCapacity: true)
        endingReviews.removeAll(keepingCapacity: true)
        firstRetakeCueInUpdate = nil
        firstRetakeWordInUpdate = nil
        confirmedPhraseEnd = nil
        possibleRetakeCue = nil
        guard !cues.isEmpty else { return }
        let incoming = Self.tokenize(text, timing: timing)
        pending.append(contentsOf: incoming)
        var waitingForRetake = false
        let isSentenceEnd = isFinal && text.trimmingCharacters(in: .whitespacesAndNewlines).last
            .map { ".!?。！？".contains($0) } == true

        reading: while let first = pending.first {
            let forward = current < cues.count ? prefix(in: words[current], from: offset, spoken: pending) : 0
            let restart = retakeCandidate(first: first, forwardMatch: forward)
            if restart.resume {
                returnToSuspendedReading(abandon: true)
                continue
            }
            if forward == 0, current < cues.count, restart.cue == nil || restart.cue == current {
                switch RetryResolver.local(expected: words[current], offset: offset, recent: recentMatches, speech: pending) {
                case .none: break
                case .tentative:
                    waitingForRetake = true
                    possibleRetakeCue = current
                    break reading
                case let .confirmed(start, reached):
                    if firstRetakeCueInUpdate == nil {
                        firstRetakeCueInUpdate = current
                        firstRetakeWordInUpdate = start
                    }
                    confirmedPhraseEnd = reached
                    waitingForRetake = true
                    break reading
                case let .completed(start, skipped):
                    let end = skipped == 0 ? recentMatches.last?.endMs : pending.prefix(skipped).last?.endMs
                    pending.removeFirst(skipped)
                    let length = offset - start
                    recordPhraseRetake(previousWords: length, lastEnd: end, restart: pending.first?.startSpan)
                    recentMatches = Array(pending.prefix(length))
                    pending.removeFirst(length)
                    continue
                case let .emphasis(count):
                    pending.removeFirst(count)
                    recentMatches.removeAll()
                    continue
                }
            }
            if let cue = restart.cue {
                if let scope = restart.scope {
                    startHistoricalRetake(at: cue, wholeParagraph: scope == .paragraph, verifiedOpening: restart.verifiedOpening)
                } else {
                    events.append(.retake(cue: cue, abandoned: cue == current && offset >= 2, restart: first.startSpan))
                    rewind(to: cue)
                }
                continue
            }
            if restart.wait {
                possibleRetakeCue = restart.possibleCue
                waitingForRetake = true
                break
            }

            if current == cues.count {
                if isFinal {
                    let last = cues.count - 1
                    if !needsRecovery(skipping: pending.count) {
                        addChange(cue: last, removed: words[last].suffix(0), added: pending)
                    }
                    pending.removeAll()
                }
                break
            }

            let expected = words[current]
            if forward > 0 {
                unalignedUpdates = 0
                states[current].spoken.formUnion(offset..<(offset + forward))
                for (index, word) in pending.prefix(forward).enumerated() {
                    events.append(.matched(cue: current, word: offset + index, startMs: word.startSpan?.startMs, endMs: word.endMs))
                }
                recentMatches.append(contentsOf: pending.prefix(forward))
                pending.removeFirst(forward)
                advance(by: forward, matchedEnding: true)
            } else if let replay = inflectedPhraseReplay(in: expected, speech: first) {
                let restart = pending.dropFirst().first?.startSpan
                recordPhraseRetake(previousWords: replay, lastEnd: first.endMs, restart: restart)
                pending.removeFirst(replay + 1)
            } else if let next = nextCueAnchor() {
                let recovering = needsRecovery(skipping: next.skipped)
                if next.cue == current {
                    if next.word < offset {
                        events.append(.retake(cue: current, abandoned: false, restart: nil))
                        rewind(to: current)
                    }
                } else {
                    if next.cue == current + 1, recoverMandarinTail(in: expected, before: next.skipped) {
                        read.insert(current)
                        events.append(.changed(cue: current))
                        events.append(.completed(cue: current, matchedEnding: false))
                    } else if !recovering, offset >= 2, next.cue == current + 1 {
                        if isFinal, next.skipped == 0, offset == expected.count - 1 {
                            requestEndingReview(expected: expected, nextWord: first)
                        }
                        addChange(cue: current, removed: expected[offset...], added: pending.prefix(next.skipped))
                        read.insert(current)
                        events.append(.completed(cue: current, matchedEnding: false))
                    }
                    current = next.cue
                    offset = 0
                    recentMatches.removeAll()
                }
                unalignedUpdates = 0
                pending.removeFirst(next.skipped)
            } else if let anchor = editAnchor(in: expected), !needsRecovery(skipping: anchor.skipped) {
                if offset == 0, anchor.word == 0, current > 0, read.contains(current - 1),
                   let boundary = pending.prefix(anchor.skipped).lastIndex(where: \.endsSentence) {
                    let previous = current - 1
                    let end = pending.index(after: boundary)
                    addChange(cue: previous, removed: words[previous].suffix(0), added: pending[..<end])
                    pending = pending[end...]
                    continue
                }
                addChange(
                    cue: current, removed: expected[offset..<anchor.word],
                    added: pending.prefix(anchor.skipped)
                )
                pending.removeFirst(anchor.skipped)
                advance(by: anchor.word - offset)
            } else if isFinal, recoverMandarinTail(in: expected, before: pending.count) {
                pending.removeAll()
                events.append(.changed(cue: current))
                advance(by: expected.count - offset)
            } else if isSentenceEnd, !needsRecovery(skipping: pending.count),
                      offset >= max(2, expected.count / 2),
                      pending.count <= expected.count - offset + 8,
                      !expected[offset].key.hasPrefix(first.key) {
                addChange(cue: current, removed: expected[offset...], added: pending)
                pending.removeAll()
                advance(by: expected.count - offset)
            } else {
                break
            }
        }
        // The recovery window bounds unrelated speech. A live chain still
        // needs its first attempt and every intervening word for coverage.
        if !waitingForRetake { pending = Array(pending.suffix(160))[...] }
        if pending.isEmpty {
            unalignedUpdates = 0
            unalignedSpeech = nil
        } else if isFinal, !waitingForRetake, !incoming.isEmpty, pending.count >= 3 {
            unalignedUpdates = min(unalignedUpdates + 1, 2)
            unalignedSpeech = Self.spokenText(pending.suffix(min(incoming.count, 12)))
        } else if let unalignedSpeech, !Self.spokenText(pending).contains(unalignedSpeech) {
            self.unalignedSpeech = nil
        }
    }

    private func needsRecovery(skipping count: Int) -> Bool {
        count > 0 && (unalignedUpdates >= 2 || count > 12)
    }

    private func inflectedPhraseReplay(in expected: [Word], speech: Word) -> Int? {
        // A recognizer can change the abandoned word's number. Only relax that word
        // when the second occurrence matches the manuscript and continues past it.
        let key = expected[offset].key
        guard key.count >= 4, speech.key == key + "s" || key == speech.key + "s" else { return nil }
        let limit = min(5, offset - 1, recentMatches.count)
        guard limit >= 1, expected.count - offset >= 2 else { return nil }
        let restart = pending.dropFirst()
        return (1...limit).reversed().first { count in
            prefix(in: expected, from: offset - count, spoken: restart) >= count + 2
        }
    }

    private mutating func recordPhraseRetake(previousWords: Int, lastEnd: Int?, restart: CaptureSpan?) {
        noteRetake(at: current, word: offset - previousWords)
        if recentMatches.count >= previousWords,
           let start = recentMatches.suffix(previousWords).first?.startSpan?.startMs,
           let lastEnd, let restart, start < lastEnd, lastEnd <= restart.startMs {
            let firstWordEnd = previousWords >= 2 ? recentMatches.suffix(previousWords).first?.endMs : nil
            events.append(.phraseRetake(cue: current, previous: .init(startMs: start, endMs: lastEnd),
                                        restart: restart, firstWordEnd: firstWordEnd))
        }
        recentMatches.removeAll()
    }

    private mutating func advance(by count: Int, matchedEnding: Bool = false) {
        offset += count
        if offset == words[current].count {
            read.insert(current)
            events.append(.completed(cue: current, matchedEnding: matchedEnding))
            current += 1
            offset = 0
            recentMatches.removeAll()
            if current == suspended?.rereadRange.upperBound {
                returnToSuspendedReading(abandon: false)
            }
        }
    }

    private mutating func noteRetake(at cue: Int, word: Int = 0) {
        if firstRetakeCueInUpdate == nil {
            firstRetakeCueInUpdate = cue
            firstRetakeWordInUpdate = word
        }
        retakeCue = cue
        retakeCount += 1
    }

    private mutating func rewind(to cue: Int) {
        for index in cue..<min(current + 1, cues.count) {
            states[index] = CueState()
            read.remove(index)
        }
        current = cue
        offset = 0
        noteRetake(at: cue)
        recentMatches.removeAll()
    }

    private mutating func startHistoricalRetake(at cue: Int, wholeParagraph: Bool, verifiedOpening: Bool) {
        if suspended != nil { returnToSuspendedReading(abandon: true) }
        let range = wholeParagraph ? paragraphs[paragraphForCue[cue]] : cue..<(cue + 1)
        suspended = SuspendedReading(
            cue: current, offset: offset, rereadRange: range,
            priorStates: Array(states[range]), priorRead: range.filter(read.contains),
            priorRecentMatches: recentMatches
        )
        events.append(.historicalRetake(cue: cue, interrupted: current, wholeParagraph: wholeParagraph, verifiedOpening: verifiedOpening))
        for index in range { states[index] = CueState() }
        read.subtract(range)
        current = cue
        offset = 0
        noteRetake(at: cue)
        recentMatches.removeAll()
    }

    private mutating func returnToSuspendedReading(abandon: Bool) {
        guard let suspended else { return }
        if abandon {
            events.append(.abandonedHistoricalRetake(cue: suspended.rereadRange.lowerBound))
            states.replaceSubrange(suspended.rereadRange, with: suspended.priorStates)
            read.subtract(suspended.rereadRange)
            read.formUnion(suspended.priorRead)
        }
        current = suspended.cue
        offset = suspended.offset
        recentMatches = suspended.priorRecentMatches
        self.suspended = nil
    }

    private typealias RereadScope = RetryResolver.RereadScope
    private typealias RereadCandidate = RetryResolver.RereadCandidate

    private func retakeCandidate(
        first: Word, forwardMatch: Int
    ) -> (cue: Int?, scope: RereadScope?, resume: Bool, wait: Bool, verifiedOpening: Bool, possibleCue: Int?) {
        let focus = suspended?.cue ?? current
        let currentParagraph = current < cues.count ? paragraphForCue[current] : paragraphs.count
        let limit = focus < cues.count ? paragraphForCue[focus] : paragraphs.count
        let matchingOpenings = anchorsByFirstWord[first.key, default: []]
        var forward = forwardMatch
        if current < cues.count {
            let continuation = paragraphs[currentParagraph]
            let currentWords = Array(words[current].dropFirst(offset).prefix(18))
            let nextWords = words[(current + 1)..<continuation.upperBound].lazy.flatMap { $0 }
            let remaining = currentWords + Array(nextWords.prefix(18 - currentWords.count))
            forward = prefix(in: remaining, from: 0, spoken: pending)
        }
        var competing = forward
        if suspended == nil {
            for index in matchingOpenings where index > currentParagraph {
                let score = prefix(in: openings[index], from: 0, spoken: pending)
                if score >= seedLength(for: openings[index]) { competing = max(competing, score) }
            }
        }

        let resumeScore: Int
        let resumeRequired: Int
        if let suspended, suspended.cue < cues.count {
            let continuation = words[suspended.cue]
            let resumed = prefix(in: continuation, from: suspended.offset, spoken: pending)
            let resumedRequired = min(continuation.count - suspended.offset, first.isHan ? 6 : 4)
            let opening = openings[paragraphForCue[suspended.cue]]
            let restarted = prefix(in: opening, from: 0, spoken: pending)
            let restartedRequired = seedLength(for: opening)
            if resumed >= resumedRequired && resumed >= restarted {
                (resumeScore, resumeRequired) = (resumed, resumedRequired)
            } else {
                (resumeScore, resumeRequired) = (restarted, restartedRequired)
            }
        } else {
            (resumeScore, resumeRequired) = (0, 1)
        }

        let matchingSentences = sentenceAnchors[first.key, default: []]
        if suspended == nil {
            for index in matchingSentences where index > current && index - current <= 3 {
                let score = prefix(in: words[index], from: 0, spoken: pending)
                if score >= seedLength(for: words[index]) { competing = max(competing, score) }
            }
        }

        var candidates: [RereadCandidate] = []
        if current < cues.count {
            let head = suspended?.rereadRange.lowerBound ?? paragraphs[currentParagraph].lowerBound
            let recent = max(head, current - 3)
            let locals = (head < recent ? [head] : []) + Array(recent...current)
            for index in locals where index == current ? offset >= 2 : cues[index].startsParagraph {
                let expected = words[index]
                guard expected.first?.key == first.key, expected.count >= 2 else { continue }
                candidates.append(exactReread(cue: index, expected: expected, minimum: seedLength(for: expected), scope: nil))
            }
        }
        for index in matchingOpenings where index < limit && index != currentParagraph {
            let range = paragraphs[index]
            guard range.contains(where: { read.contains($0) || !states[$0].spoken.isEmpty }) else { continue }
            let expected = openings[index]
            let minimum = first.isHan ? 8 : 5
            guard expected.count >= (first.isHan ? 5 : 3) else { continue }
            candidates.append(exactReread(cue: range.lowerBound, expected: expected, minimum: minimum, scope: .paragraph))
        }
        for cue in matchingSentences where cue < focus && cue != current && read.contains(cue) {
            let expected = words[cue]
            guard expected.count >= 3 else { continue }
            candidates.append(exactReread(cue: cue, expected: expected, minimum: first.isHan ? 8 : 5, scope: .sentence))
        }
        return RetryResolver.rank(
            candidates, competing: competing, resumeScore: resumeScore,
            resumeRequired: resumeRequired, isHan: first.isHan
        ) {
            approximateRetake(focus: focus, competing: max(competing, resumeScore))
        }
    }

    private func exactReread(cue: Int, expected: [Word], minimum: Int, scope: RereadScope?) -> RereadCandidate {
        let score = prefix(in: expected, from: 0, spoken: pending)
        return RereadCandidate(
            cue: cue, score: score, required: min(expected.count, minimum),
            waits: score == pending.count && score < expected.count, scope: scope
        )
    }

    private func approximateRetake(focus: Int, competing: Int) -> (cue: Int, scope: RereadScope)? {
        let spoken = pending.prefix(16).map(\.key)
        let minimum = pending.first?.isHan == true ? 6 : 4
        guard spoken.count >= minimum, competing < spoken.count else { return nil }

        let nominations = Set(spoken.map(CueAlignment.key)).reduce(into: [Int: Int]()) { counts, word in
            for cue in alignmentIndex[word, default: []] { counts[cue, default: 0] += 1 }
        }
        let nearbyCount = min(cues.count, focus + 4)
        var alternatives = CueAlignment.exactScore(competing)
        var historical: [(cue: Int, scope: RereadScope, score: Int)] = []
        for (cue, commonWords) in nominations where commonWords >= 2 {
            if cue >= focus {
                guard cue < nearbyCount else { continue }
                let start = cue == current ? offset : 0
                let expected = words[cue].dropFirst(start).map(\.key)
                if let score = alignment.score(expected: expected, spoken: spoken, minimumMatches: minimum) {
                    alternatives = max(alternatives, score)
                }
                continue
            }
            guard cue != current, read.contains(cue), !((suspended?.rereadRange.contains(cue)) ?? false) else { continue }
            let paragraph = paragraphForCue[cue]
            let focusParagraph = focus < cues.count ? paragraphForCue[focus] : paragraphs.count
            let scope: RereadScope = cues[cue].startsParagraph && paragraph < focusParagraph ? .paragraph : .sentence
            guard scope == .paragraph || !cues[cue].startsParagraph else { continue }
            let expected = words[cue].map(\.key)
            if let score = alignment.score(expected: expected, spoken: spoken, minimumMatches: minimum) {
                historical.append((cue, scope, score))
            }
        }
        let ranked = historical.sorted { $0.score > $1.score }
        guard let best = ranked.first,
              best.score >= max(alternatives, ranked.dropFirst().first?.score ?? 0) + 3 else { return nil }
        return (best.cue, best.scope)
    }

    private func nextCueAnchor() -> (cue: Int, word: Int, skipped: Int)? {
        let upperBound = suspended?.rereadRange.upperBound ?? cues.count
        guard current < upperBound else { return nil }
        var firstApproximate: (cue: Int, word: Int, skipped: Int)?
        for (skipped, index) in pending.indices.enumerated() {
            let recovering = needsRecovery(skipping: skipped)
            // A short unmatched tail from a previous packet can precede a clean
            // restart. Check it before a later sentence can swallow the entire retry.
            let checkRestart = skipped > 0 && offset >= 2 && !recovering
            let firstCue = recovering || checkRestart ? current : current + 1
            guard firstCue < upperBound else { continue }
            let speech = pending[index...]
            switch locator.anchor(
                in: firstCue..<upperBound, continuation: recovering ? (current, offset) : nil, speech: speech
            ) {
            case .ambiguous:
                // A fuzzy alignment may have consumed the same shared opening.
                firstApproximate = nil
                continue
            case .none:
                break
            case .unique(let anchor):
                let cue = anchor.cue
                if let firstApproximate, firstApproximate.cue < cue,
                   firstApproximate.skipped + 4 <= skipped { return firstApproximate }
                if !recovering, skipped > 0, let edit = editAnchor(in: words[current]),
                   cue != current || edit.skipped < skipped { return nil }
                return (cue, anchor.words.lowerBound, skipped)
            }
            // Fuzzy evidence is weaker. Keep that search local to avoid jumping
            // across the manuscript on a handful of common words.
            if recovering, firstApproximate == nil {
                let spoken = speech.prefix(16).map(\.key)
                var approximate: [(cue: Int, score: Int)] = []
                for cue in firstCue..<min(upperBound, current + 4) {
                    let expected = words[cue]
                    if let score = alignment.score(
                        expected: expected.map(\.key), spoken: spoken, minimumMatches: expected[0].isHan ? 6 : 4
                    ) {
                        approximate.append((cue, score))
                    }
                }
                let ranked = approximate.sorted { $0.score > $1.score }
                if let best = ranked.first, best.score >= (ranked.dropFirst().first?.score ?? 0) + 3 {
                    firstApproximate = (best.cue, 0, skipped)
                }
            }
        }
        return firstApproximate
    }

    private func editAnchor(in expected: [Word]) -> (word: Int, skipped: Int)? {
        var best: (word: Int, skipped: Int, cost: Int)?
        for word in offset..<min(expected.count, offset + 12) {
            let remaining = expected.count - word
            let required = min(remaining, expected[word].isHan ? 3 : 2)
            if required == 1, offset == 0 { continue }
            for index in pending.indices.prefix(40) {
                let skipped = pending.distance(from: pending.startIndex, to: index)
                guard word != offset || skipped > 0 else { continue }
                let cost = word - offset + skipped
                if let best, cost >= best.cost { continue }
                if prefix(in: expected, from: word, spoken: pending[index...]) >= required {
                    best = (word, skipped, cost)
                }
            }
        }
        return best.map { ($0.word, $0.skipped) }
    }

    private func seedLength(for words: [Word]) -> Int {
        min(words.count, words.first?.isHan == true ? 5 : 3)
    }

    private func prefix(in expected: [Word], from index: Int, spoken: ArraySlice<Word>) -> Int {
        zip(expected[index...], spoken).prefix(while: { $0.key == $1.key }).count
    }

    private mutating func requestEndingReview(expected: [Word], nextWord: Word) {
        let anchors = recentMatches.suffix(3)
        guard anchors.count == 3, !expected[offset].isHan,
              let start = anchors.first?.startSpan?.startMs, let end = anchors.last?.endMs,
              let nextStart = nextWord.startSpan?.startMs,
              nextStart >= end - 120, nextStart - start <= 5_000,
              anchors.map(\.key) == expected[..<offset].suffix(3).map(\.key)
        else { return }
        let review = EndingReview(
            audio: .init(startMs: max(0, start - 750), endMs: nextStart + 380),
            cue: current, word: offset, expected: anchors.map(\.key) + [expected[offset].key],
            lastMatchedEnd: end, nextCueStart: nextStart
        )
        states[current].endingReview = review
        endingReviews.append(review)
    }

    /// The second recognizer must hear the same anchors and ending in the same
    /// take. A word from a later occurrence must not update this attempt.
    @discardableResult
    public mutating func confirmEnding(_ review: EndingReview, with transcript: [TimedText]) -> Bool {
        guard states.indices.contains(review.cue), states[review.cue].endingReview == review else { return false }
        let spoken = Self.tokenize(transcript.map(\.text).joined(), timing: transcript)
        let count = review.expected.count
        guard spoken.count >= count, (0...(spoken.count - count)).contains(where: { index in
            let passage = spoken[index..<(index + count)]
            guard passage.map(\.key) == review.expected, let end = passage.last?.endMs else { return false }
            return end >= review.lastMatchedEnd - 120 && end <= review.nextCueStart + 160
        }) else { return false }

        states[review.cue].spoken.insert(review.word)
        let range = words[review.cue][review.word].range
        states[review.cue].changes.removeAll { $0.range == range && $0.spoken.isEmpty }
        states[review.cue].endingReview = nil
        return true
    }

    private mutating func recoverMandarinTail(in expected: [Word], before skipped: Int) -> Bool {
        let remaining = expected.count - offset
        guard offset >= 4, (1...3).contains(remaining), skipped >= remaining,
              expected[offset...].allSatisfy(\.isHan) else { return false }
        let speech = pending.prefix(skipped)
        guard zip(expected[offset...], speech.suffix(remaining)).allSatisfy({ Self.sameMandarinSound($0, $1) })
        else { return false }
        // When the recognizer buffered extra speech, require the preceding
        // script characters too. A stray homophone cannot close the cue.
        if skipped > remaining {
            let neighbor = speech.dropLast(remaining).suffix(2)
            guard neighbor.map(\.key) == expected[..<offset].suffix(2).map(\.key) else { return false }
        }
        states[current].contextual.formUnion(offset..<expected.count)
        return true
    }

    private static func sameMandarinSound(_ expected: Word, _ spoken: Word) -> Bool {
        guard expected.isHan, spoken.isHan else { return false }
        if expected.key == spoken.key { return true }
        guard let sound = mandarinSound(expected.text) else { return false }
        return sound == mandarinSound(spoken.text)
    }

    private static func mandarinSound(_ text: String) -> String? {
        guard let sound = text.applyingTransform(.mandarinToLatin, reverse: false)?
            .folding(options: [.diacriticInsensitive], locale: nil), sound != text else { return nil }
        return sound
    }

    private mutating func addChange(cue: Int, removed: ArraySlice<Word>, added: ArraySlice<Word>) {
        guard !removed.isEmpty || !added.isEmpty else { return }
        if removed.count == 1, let word = removed.first, ["点", "點", "时", "時"].contains(word.text),
           added.count == 1, added.first?.isZeroClockMinutes == true {
            states[cue].contextual.insert(removed.startIndex)
        } else if removed.count == added.count, removed.allSatisfy(\.isHan), added.allSatisfy(\.isHan) {
            var gapStart = 0
            for (index, pair) in zip(removed, added).enumerated() where Self.sameMandarinSound(pair.0, pair.1) {
                if index > gapStart {
                    appendChange(cue: cue, removed: removed.dropFirst(gapStart).prefix(index - gapStart),
                                 added: added.dropFirst(gapStart).prefix(index - gapStart))
                }
                states[cue].contextual.insert(removed.startIndex + index)
                gapStart = index + 1
            }
            if gapStart < removed.count {
                appendChange(cue: cue, removed: removed.dropFirst(gapStart), added: added.dropFirst(gapStart))
            }
        } else {
            appendChange(cue: cue, removed: removed, added: added)
        }
        if cue == current { recentMatches.removeAll() }
        // Approximate display matches are still insufficient for an audio cut.
        events.append(.changed(cue: cue))
    }

    private mutating func appendChange(cue: Int, removed: ArraySlice<Word>, added: ArraySlice<Word>) {
        let range: Range<String.Index>
        if let first = removed.first, let last = removed.last {
            range = first.range.lowerBound..<last.range.upperBound
        } else {
            let cueWords = words[cue]
            let insertion = removed.startIndex < cueWords.count
                ? cueWords[removed.startIndex].range.lowerBound
                : cueWords[cueWords.count - 1].range.upperBound
            range = insertion..<insertion
        }

        let original = String(cues[cue].text[range])
        let spoken = Self.spokenText(added)
        states[cue].changes.append(Change(
            range: range, original: original, spoken: spoken,
            requiresReview: removed.contains(where: \.isHan) && added.contains(where: \.isHan)
        ))
    }

    private static func spokenText(_ words: ArraySlice<Word>) -> String {
        var spoken = ""
        var previous: Word?
        for word in words {
            if let previous, !previous.isHan || !word.isHan { spoken += " " }
            spoken += word.text
            previous = word
        }
        return spoken
    }

    private static func tokenize(_ text: String, timing: [TimedText] = []) -> [Word] {
        let range = NSRange(text.startIndex..., in: text)
        let ranges = wordsPattern.matches(in: text, range: range).compactMap { Range($0.range, in: text) }
        // A timed run can cover several tokens, especially in Chinese. Only its first
        // token has a known onset and only its last token has a known ending.
        var position = 0
        let timestamps = timing.compactMap { run -> (first: NSRange, last: NSRange, span: CaptureSpan)? in
            defer { position += run.text.utf16.count }
            guard let span = run.span, span.startMs >= 0, span.endMs > span.startMs else { return nil }
            let matches = Self.wordsPattern.matches(in: run.text, range: NSRange(0..<run.text.utf16.count))
            guard let first = matches.first?.range, let last = matches.last?.range else { return nil }
            return (
                NSRange(location: position + first.location, length: first.length),
                NSRange(location: position + last.location, length: last.length),
                span
            )
        }
        let timingMatches = timing.isEmpty || timing.map(\.text).joined() == text
        var spanIndex = 0
        return ranges.enumerated().map { index, range in
            let surface = String(text[range])
            let nextStart = index + 1 < ranges.count ? ranges[index + 1].lowerBound : text.endIndex
            let endsSentence = text[range.upperBound..<nextStart].contains { ".!?。！？".contains($0) }
            let key = surface.folding(options: [.diacriticInsensitive, .widthInsensitive, .caseInsensitive], locale: nil)
                .filter { $0.isLetter || $0.isNumber }
            let isZeroClockMinutes: Bool
            if surface == "00", index > 0 {
                let previous = ranges[index - 1]
                let separator = text[previous.upperBound..<range.lowerBound]
                isZeroClockMinutes = (separator == ":" || separator == "：") &&
                    Int(text[previous]).map { (0...23).contains($0) } == true
            } else {
                isZeroClockMinutes = false
            }
            let wordRange = NSRange(range, in: text)
            while spanIndex < timestamps.count, NSMaxRange(timestamps[spanIndex].last) <= wordRange.location {
                spanIndex += 1
            }
            let timed = timingMatches && spanIndex < timestamps.count ? timestamps[spanIndex] : nil
            return Word(
                text: surface, key: CueAlignment.key(numberKeys[key] ?? key),
                isHan: surface.range(of: #"^\p{Han}$"#, options: .regularExpression) != nil,
                isZeroClockMinutes: isZeroClockMinutes, endsSentence: endsSentence,
                trailsOff: text[range.upperBound..<nextStart].contains("…") || text[range.upperBound..<nextStart].contains("..."),
                startSpan: timed?.first == wordRange ? timed?.span : nil,
                endMs: timed?.last == wordRange ? timed?.span.endMs : nil,
                range: range
            )
        }
    }
}


extension PromptProgress {
    public struct MandarinRetake: Sendable {
        public struct Rendition: Sendable {
            public let opening: CaptureSpan
            public let endMs: Int
            var precedingEndMs: Int? = nil
        }

        public let paragraph: Int
        public let previous: Rendition
        public let repeatRead: Rendition
    }

    public struct MandarinRetakeWindow: Sendable {
        public let audio: CaptureSpan
        fileprivate let cue: Int
        fileprivate let earlierEnd: Int
        fileprivate let repeatRead: MandarinRetake.Rendition
    }

    /// Proposes a cut when a complete reading immediately follows another
    /// reading of the same cue or its unique opening. A trailing clause
    /// may restart after a full reading if both copies match exactly.
    public func mandarinRetakeEvidence(
        in transcript: [TimedText], verifiedLive: [TimedText] = []
    ) -> (retakes: [MandarinRetake], windows: [MandarinRetakeWindow]) {
        let eligible = words.indices.filter { words[$0].count >= 8 && words[$0].allSatisfy(\.isHan) }
        let sounds = Dictionary(uniqueKeysWithValues: eligible.map { cue in
            (cue, words[cue].map { Self.mandarinSound($0.text) ?? $0.key })
        })
        let bySound = Dictionary(grouping: eligible) { sounds[$0] ?? [] }
        let unique = bySound.values.filter { $0.count == 1 }.compactMap(\.first)
        let openings = Dictionary(grouping: unique) { cue in Array((sounds[cue] ?? []).prefix(2)) }
        let speech = Self.tokenize(transcript.map(\.text).joined(), timing: transcript)
        let live = Self.tokenize(verifiedLive.map(\.text).joined(), timing: verifiedLive)
        var previous: (cue: Int, end: Int, rendition: MandarinRetake.Rendition)?
        var retakes: [MandarinRetake] = []
        var windows: [MandarinRetakeWindow] = []
        var position = 0

        while position + 1 < speech.count {
            let key = speech[position..<(position + 2)].map { Self.mandarinSound($0.text) ?? $0.key }
            let matches = (openings[key] ?? []).compactMap { cue in
                let followsSameCue = previous?.cue == cue && previous?.end == position
                return mandarinRendition(cue: cue, at: position, speech: speech, followingSameCue: followsSameCue)
                    .map { (cue, $0) }
            }
            guard matches.count == 1, let (cue, rendition) = matches.first else {
                position += 1
                continue
            }
            let end = position + words[cue].count
            if let previous, previous.cue == cue, previous.end == position,
               previous.rendition.endMs <= rendition.opening.startMs,
               rendition.opening.startMs - previous.rendition.endMs <= 8_000 {
                retakes.append(MandarinRetake(paragraph: paragraphForCue[cue], previous: previous.rendition, repeatRead: rendition))
            } else if let abandoned = abandonedMandarinPrefix(cue: cue, before: position,
                                                              after: previous?.end ?? 0, speech: speech,
                                                              restartMs: rendition.opening.startMs) {
                retakes.append(MandarinRetake(paragraph: paragraphForCue[cue], previous: abandoned, repeatRead: rendition))
            } else if let window = mandarinReviewWindow(cue: cue, before: position, repeatRead: rendition, speech: speech) {
                if let retake = corroboratedRetake(window, before: position, file: speech, live: live)
                    ?? corroboratedSuffix(window, before: position, file: speech, live: live) {
                    retakes.append(retake)
                } else {
                    windows.append(window)
                }
            }
            if let tail = repeatedMandarinEnding(cue: cue, end: end, speech: speech, first: rendition) {
                retakes.append(tail)
            }
            previous = (cue, end, rendition)
            position = end
        }
        return (retakes, windows)
    }

    /// Only resolve an existing file review window. Both full readings must
    /// be adjacent on the live clock, and each disputed character must have
    /// exact support in at least one pass. Keep the file's acoustic hints.
    private func corroboratedRetake(
        _ window: MandarinRetakeWindow, before position: Int, file: [Word], live: [Word]
    ) -> MandarinRetake? {
        let expected = words[window.cue]
        let count = expected.count
        guard position >= count, live.count >= count * 2,
              let opening = file[position - count].startSpan else { return nil }
        let earlier = file[(position - count)..<position]
        for restart in count...(live.count - count) {
            guard let end = live[restart - 1].endMs, abs(end - window.earlierEnd) <= 150,
                  let second = mandarinRendition(cue: window.cue, at: restart, speech: live),
                  end <= second.opening.startMs, abs(second.endMs - window.repeatRead.endMs) <= 150,
                  let onset = live[restart - count].startSpan,
                  onset.startMs <= opening.endMs, opening.startMs <= onset.endMs else { continue }
            let first = live[(restart - count)..<restart]
            guard zip(expected, zip(earlier, first)).allSatisfy({ word, pair in
                let (source, spoken) = pair
                return Self.sameMandarinSound(word, spoken) &&
                    (word.key == source.key || word.key == spoken.key)
            }) else { continue }
            return MandarinRetake(
                paragraph: paragraphForCue[window.cue],
                previous: .init(opening: opening, endMs: window.earlierEnd), repeatRead: window.repeatRead
            )
        }
        return nil
    }

    /// Live recognition may omit the first few characters. Require the file
    /// to supply both openings and an exact second reading. The long live
    /// suffix must resolve the only disagreement at its actual word time.
    private func corroboratedSuffix(
        _ window: MandarinRetakeWindow, before position: Int, file: [Word], live: [Word]
    ) -> MandarinRetake? {
        let expected = words[window.cue]
        let count = expected.count
        let length = max(12, count - 3)
        guard position >= count, live.count >= length + count,
              let opening = file[position - count].startSpan,
              file[position..<(position + count)].map(\.text) == expected.map(\.text) else { return nil }
        let first = file[(position - count)..<position]
        let differences = expected.indices.filter { first[first.startIndex + $0].text != expected[$0].text }
        guard differences.count == 1, let slot = differences.first,
              slot >= count - length + 4, slot < count - 4 else { return nil }
        let disputed = first[first.startIndex + slot]
        guard let hint = disputed.startSpan,
              [disputed, expected[slot]].allSatisfy({
                  $0.isHan && $0.text.first?.isNumber == false && !Self.numberKeys.values.contains($0.key)
              }) else { return nil }

        for restart in length...(live.count - count) {
            guard let end = live[restart - 1].endMs, abs(end - window.earlierEnd) <= 150,
                  let onset = live[restart].startSpan, onset.startMs < window.repeatRead.opening.endMs,
                  onset.endMs > window.repeatRead.opening.startMs,
                  let last = live[restart + count - 1].endMs, abs(last - window.repeatRead.endMs) <= 150,
                  zip(expected.prefix(2), live[restart...]).allSatisfy({ Self.sameMandarinSound($0, $1) }),
                  live[(restart - length)..<restart].map(\.text) == expected.suffix(length).map(\.text),
                  let word = live[(restart - length)...(restart - count + slot)].reversed().compactMap(\.startSpan).first,
                  word.endMs - word.startMs <= 1000, word.startMs < hint.endMs, hint.startMs < word.endMs
            else { continue }
            return MandarinRetake(
                paragraph: paragraphForCue[window.cue],
                previous: .init(opening: opening, endMs: window.earlierEnd), repeatRead: window.repeatRead
            )
        }
        return nil
    }

    public func confirmMandarinRetake(
        _ window: MandarinRetakeWindow, in transcript: [TimedText]
    ) -> MandarinRetake? {
        let speech = Self.tokenize(transcript.map(\.text).joined(), timing: transcript)
        for position in speech.indices {
            if let earlier = mandarinRendition(cue: window.cue, at: position, speech: speech),
               abs(earlier.endMs - window.earlierEnd) <= 650,
               earlier.endMs <= window.repeatRead.opening.startMs {
                return MandarinRetake(
                    paragraph: paragraphForCue[window.cue], previous: earlier, repeatRead: window.repeatRead
                )
            }
        }
        return nil
    }

    private func mandarinRendition(
        cue: Int, at position: Int, speech: [Word], followingSameCue: Bool = false
    ) -> MandarinRetake.Rendition? {
        let expected = words[cue]
        let end = position + expected.count
        guard end <= speech.count, let opening = speech[position].startSpan, let endMs = speech[end - 1].endMs,
              opening.endMs <= endMs, speech[end - 1].key == expected.last?.key else { return nil }
        let spoken = speech[position..<end]
        guard zip(expected.prefix(2), spoken.prefix(2)).allSatisfy({ Self.sameMandarinSound($0, $1) }) else { return nil }
        let mismatches = zip(expected, spoken).filter { $0.key != $1.key }
        let near = mismatches.filter { !Self.sameMandarinSound($0.0, $0.1) }
        let strict = mismatches.count <= max(1, expected.count / 10) &&
            (near.isEmpty || (near.count == 1 && Self.closeMandarinVowel(near[0].0, near[0].1)))
        // A consecutive full reading can corroborate an ASR error at the
        // opening when the long remainder matches the script exactly.
        let corroborated = expected.count >= 15 &&
            expected.dropFirst(3).map(\.key) == spoken.dropFirst(3).map(\.key) &&
            (near.isEmpty || (followingSameCue && Self.similarMandarinNasalEnding(expected[2], speech[position + 2])))
        guard strict || corroborated else { return nil }
        return .init(opening: opening, endMs: endMs)
    }

    private func repeatedMandarinEnding(
        cue: Int, end: Int, speech: [Word], first: MandarinRetake.Rendition
    ) -> MandarinRetake? {
        let expected = words[cue]
        guard expected.count > 8, end < speech.count, let restart = speech[end].startSpan,
              (0...3000).contains(restart.startMs - first.endMs) else { return nil }
        for offset in 1...(expected.count - 8) {
            let separator = cues[cue].text[expected[offset - 1].range.upperBound..<expected[offset].range.lowerBound]
            let count = expected.count - offset
            guard separator.contains(where: { "，,；;".contains($0) }), end + count <= speech.count,
                  let opening = speech[end - count].startSpan, let finish = speech[end + count - 1].endMs,
                  finish > restart.endMs else { continue }
            let tail = expected[offset...].map(\.key)
            guard speech[(end - count)..<end].map(\.key) == tail,
                  speech[end..<(end + count)].map(\.key) == tail,
                  !words.indices.contains(where: { other in
                      other != cue && words[other].prefix(8).map(\.key) == Array(tail.prefix(8))
                  }) else { continue }
            return .init(paragraph: paragraphForCue[cue], previous: .init(opening: opening, endMs: first.endMs),
                         repeatRead: .init(opening: restart, endMs: finish))
        }
        return nil
    }

    private func abandonedMandarinPrefix(
        cue: Int, before position: Int, after lowerBound: Int, speech: [Word], restartMs: Int
    ) -> MandarinRetake.Rendition? {
        let expected = words[cue]
        let minimum = 8
        let maximum = min(expected.count - 2, position - lowerBound)
        guard maximum >= minimum, let end = speech[position - 1].endMs,
              end <= restartMs, restartMs - end <= 3_000 else { return nil }
        for count in stride(from: maximum, through: minimum, by: -1) {
            let start = position - count
            let prefix = speech[start..<position]
            let differences = (0..<count).filter { !Self.sameMandarinSound(expected[$0], speech[start + $0]) }
            // Long abandoned starts can have a single internal substitution.
            // Require a clean replacement and never infer a changed quantity.
            if !differences.isEmpty {
                guard differences.count == 1, let slot = differences.first, count >= 12,
                      slot >= 4, slot < count - 4, speech[start + slot].isHan,
                      !Self.numberKeys.values.contains(expected[slot].key),
                      !Self.numberKeys.values.contains(speech[start + slot].key),
                      expected.map(\.key) == speech[position..<(position + expected.count)].map(\.key)
                else { continue }
            }
            guard let opening = speech[start].startSpan,
                  !words.indices.contains(where: { other in
                      other != cue && words[other].count >= count &&
                          zip(words[other].prefix(count), prefix).allSatisfy { Self.sameMandarinSound($0, $1) }
                  }) else { continue }
            return .init(opening: opening, endMs: end, precedingEndMs: start > 0 ? speech[start - 1].endMs : nil)
        }
        return nil
    }

    private static func similarMandarinNasalEnding(_ expected: Word, _ spoken: Word) -> Bool {
        guard expected.isHan, spoken.isHan, !numberKeys.values.contains(expected.key), !numberKeys.values.contains(spoken.key),
              let first = mandarinSound(expected.text), let second = mandarinSound(spoken.text) else { return false }
        let vowels = "aeiouü"
        let firstFinal = first.drop(while: { !vowels.contains($0) })
        let secondFinal = second.drop(while: { !vowels.contains($0) })
        return ["in", "ing"].contains(firstFinal) && ["in", "ing"].contains(secondFinal)
    }

    private func mandarinReviewWindow(
        cue: Int, before position: Int, repeatRead: MandarinRetake.Rendition, speech: [Word]
    ) -> MandarinRetakeWindow? {
        let expected = words[cue]
        guard expected.count >= 12, position >= 9, let end = speech[position - 1].endMs,
              end <= repeatRead.opening.startMs, repeatRead.opening.startMs - end < 8_000,
              speech[..<position].suffix(4).map(\.key) == expected.suffix(4).map(\.key) else { return nil }
        for skipped in 0...3 {
            let start = position - expected.count + skipped
            guard start >= 0, let onset = speech[start].startSpan?.startMs else { continue }
            let mismatches = zip(expected.dropFirst(skipped), speech[start..<position]).filter {
                !Self.sameMandarinSound($0, $1)
            }
            guard mismatches.count <= 2 else { continue }
            let previousEnd = start > 0 ? speech[start - 1].endMs ?? 0 : 0
            let lower = max(previousEnd, onset - 1_600, 0)
            let upper = min(end + 650, repeatRead.opening.startMs)
            if upper > lower, upper - lower < 20_000 {
                return MandarinRetakeWindow(
                    audio: .init(startMs: lower, endMs: upper), cue: cue, earlierEnd: end, repeatRead: repeatRead
                )
            }
        }
        return nil
    }

    private static func closeMandarinVowel(_ expected: Word, _ spoken: Word) -> Bool {
        guard expected.isHan, spoken.isHan, !numberKeys.values.contains(expected.key), !numberKeys.values.contains(spoken.key),
              let first = mandarinSound(expected.text), let second = mandarinSound(spoken.text) else { return false }
        let short = first.count < second.count ? first : second
        let long = first.count < second.count ? second : first
        // A tightly bounded u/uo substitution, e.g. du/duo. Other vowel and
        // initial differences remain separate readings.
        return short.count >= 2 && short.hasSuffix("u") && long == short + "o"
    }

}
