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
        case matched(cue: Int, word: Int, span: CaptureSpan?)
        case changed(cue: Int)
        case retake(cue: Int, abandoned: Bool, restart: CaptureSpan?)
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
    }

    public struct CueState: Sendable, Equatable {
        public fileprivate(set) var spoken: Set<Int> = []
        public fileprivate(set) var changes: [Change] = []
    }

    public let cues: [Cue]
    public private(set) var events: [Event] = []
    public private(set) var current = 0
    public private(set) var read: Set<Int> = []
    public private(set) var states: [CueState]
    public private(set) var retakeCount = 0
    public private(set) var retakeCue: Int?
    public private(set) var unalignedSpeech: String?

    private struct Word: Sendable {
        let text: String
        let key: String
        let isHan: Bool
        let endsSentence: Bool
        let span: CaptureSpan?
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
    private let paragraphHeads: [Int]
    private var offset = 0
    private var pending: ArraySlice<Word> = []

    public init(script: String) {
        let tokenizer = NLTokenizer(unit: .sentence)
        let sentences = script.split(whereSeparator: \.isNewline).flatMap { line in
            let paragraph = String(line).trimmingCharacters(in: .whitespaces)
            tokenizer.string = paragraph
            return tokenizer.tokens(for: paragraph.startIndex..<paragraph.endIndex).enumerated().compactMap { index, range -> (Cue, [Word])? in
                let text = paragraph[range].trimmingCharacters(in: .whitespaces)
                let words = Self.tokenize(text)
                guard !words.isEmpty else { return nil }
                return (Cue(text: text, startsParagraph: index == 0, wordRanges: words.map(\.range)), words)
            }
        }
        cues = sentences.map(\.0)
        words = sentences.map(\.1)
        states = Array(repeating: CueState(), count: cues.count)
        let allCues = cues
        paragraphHeads = allCues.indices.filter { allCues[$0].startsParagraph }
    }

    public mutating func receive(_ text: String, isFinal: Bool = false, timing: [TimedText] = []) {
        events.removeAll(keepingCapacity: true)
        guard !cues.isEmpty else { return }
        pending.append(contentsOf: Self.tokenize(text, timing: timing))
        var waitingForRetake = false
        let isSentenceEnd = isFinal && text.trimmingCharacters(in: .whitespacesAndNewlines).last
            .map { ".!?。！？".contains($0) } == true

        while let first = pending.first {
            let forward = current < cues.count ? prefix(in: words[current], from: offset, spoken: pending) : 0
            let restart = retakeCandidate(forwardMatch: forward)
            if let cue = restart.cue {
                events.append(.retake(cue: cue, abandoned: cue == current && offset >= 2, restart: first.span))
                rewind(to: cue)
                continue
            }
            if restart.wait {
                waitingForRetake = true
                break
            }

            if current == cues.count {
                if isFinal {
                    let last = cues.count - 1
                    addChange(cue: last, removed: words[last].suffix(0), added: pending)
                    pending.removeAll()
                }
                break
            }

            let expected = words[current]
            if forward > 0 {
                states[current].spoken.formUnion(offset..<(offset + forward))
                for (index, word) in pending.prefix(forward).enumerated() {
                    events.append(.matched(cue: current, word: offset + index, span: word.span))
                }
                pending.removeFirst(forward)
                advance(by: forward, matchedEnding: true)
            } else if let next = nextCueAnchor() {
                if offset >= 2, next.cue == current + 1 {
                    addChange(cue: current, removed: expected[offset...], added: pending.prefix(next.skipped))
                    read.insert(current)
                    events.append(.completed(cue: current, matchedEnding: false))
                }
                current = next.cue
                offset = 0
                pending.removeFirst(next.skipped)
            } else if let anchor = editAnchor(in: expected) {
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
            } else if isSentenceEnd, offset >= max(2, expected.count / 2),
                      pending.count <= expected.count - offset + 8,
                      !expected[offset].key.hasPrefix(first.key) {
                addChange(cue: current, removed: expected[offset...], added: pending)
                pending.removeAll()
                advance(by: expected.count - offset)
            } else {
                break
            }
        }
        pending = Array(pending.suffix(160))[...]
        if isFinal, !waitingForRetake, pending.count >= 3 {
            unalignedSpeech = Self.spokenText(pending)
        } else if let unalignedSpeech, !Self.spokenText(pending).hasPrefix(unalignedSpeech) {
            self.unalignedSpeech = nil
        }
    }

    private mutating func advance(by count: Int, matchedEnding: Bool = false) {
        offset += count
        if offset == words[current].count {
            read.insert(current)
            events.append(.completed(cue: current, matchedEnding: matchedEnding))
            current += 1
            offset = 0
        }
    }

    private mutating func rewind(to cue: Int) {
        for index in cue..<min(current + 1, cues.count) {
            states[index] = CueState()
            read.remove(index)
        }
        current = cue
        offset = 0
        retakeCue = cue
        retakeCount += 1
    }

    private func retakeCandidate(forwardMatch: Int) -> (cue: Int?, wait: Bool) {
        let recent = max(0, current - 3)..<min(current + 1, cues.count)
        let paragraphs = paragraphHeads.lazy.filter { $0 <= current }.suffix(2)
        var wait = false
        for index in Set(recent).union(paragraphs).sorted(by: >) {
            guard index < current || offset >= 2 else { continue }
            let expected = words[index]
            let required = seedLength(for: expected)
            guard required >= 2 else { continue }
            let match = prefix(in: expected, from: 0, spoken: pending)
            if match >= required, match > forwardMatch {
                return (index, false)
            }
            if match == pending.count, match > forwardMatch { wait = true }
        }
        return (nil, wait)
    }

    private func nextCueAnchor() -> (cue: Int, skipped: Int)? {
        // A nearby sentence can recover the prompt after a skip or a delayed transcript.
        let upperBound = min(cues.count, current + 4)
        guard current + 1 < upperBound else { return nil }
        for index in pending.indices.prefix(24) {
            for next in (current + 1)..<upperBound {
                let expected = words[next]
                let required = max(seedLength(for: expected), min(6, expected.count))
                if required >= 3, prefix(in: expected, from: 0, spoken: pending[index...]) >= required {
                    // Align edits to this sentence first if it still has a nearby spoken anchor.
                    if index != pending.startIndex, editAnchor(in: words[current]) != nil { return nil }
                    return (next, pending.distance(from: pending.startIndex, to: index))
                }
            }
        }
        return nil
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

    private mutating func addChange(cue: Int, removed: ArraySlice<Word>, added: ArraySlice<Word>) {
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
        if !original.isEmpty || !spoken.isEmpty {
            states[cue].changes.append(Change(range: range, original: original, spoken: spoken))
            events.append(.changed(cue: cue))
        }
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
        // Only the first word of a timed run has a known start when it covers several words.
        var position = 0
        let timestamps = timing.compactMap { run -> (NSRange, CaptureSpan)? in
            defer { position += run.text.utf16.count }
            guard let span = run.span,
                  let first = Self.wordsPattern.firstMatch(in: run.text, range: NSRange(0..<run.text.utf16.count))
            else { return nil }
            return (NSRange(location: position + first.range.location, length: first.range.length), span)
        }
        let timingMatches = timing.isEmpty || timing.map(\.text).joined() == text
        var spanIndex = 0
        return ranges.enumerated().map { index, range in
            let surface = String(text[range])
            let nextStart = index + 1 < ranges.count ? ranges[index + 1].lowerBound : text.endIndex
            let endsSentence = text[range.upperBound..<nextStart].contains { ".!?。！？".contains($0) }
            let key = surface.folding(options: [.diacriticInsensitive, .widthInsensitive, .caseInsensitive], locale: nil)
                .filter { $0.isLetter || $0.isNumber }
            let wordRange = NSRange(range, in: text)
            while spanIndex < timestamps.count, NSMaxRange(timestamps[spanIndex].0) <= wordRange.location {
                spanIndex += 1
            }
            let timestamp = timingMatches && spanIndex < timestamps.count &&
                NSIntersectionRange(timestamps[spanIndex].0, wordRange) == wordRange ? timestamps[spanIndex].1 : nil
            return Word(
                text: surface, key: numberKeys[key] ?? key,
                isHan: surface.range(of: #"^\p{Han}$"#, options: .regularExpression) != nil,
                endsSentence: endsSentence, span: timestamp, range: range
            )
        }
    }
}
