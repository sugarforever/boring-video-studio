import RecorderCore
import SwiftUI

struct PromptReadingView: View {
    private struct ScrollTarget: Equatable {
        let cue: Int
        let retakeCount: Int
    }

    let progress: PromptProgress
    let highlighting: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var visibleRetake: Int?

    private var scrollTarget: ScrollTarget {
        ScrollTarget(cue: progress.current, retakeCount: progress.retakeCount)
    }

    private var motion: Animation? {
        reduceMotion ? nil : .easeInOut(duration: 0.22)
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 3) {
                    ForEach(progress.cues.indices, id: \.self) { index in
                        cue(at: index)
                            .id(index)
                    }
                }
                .textSelection(.enabled)
                .padding(14)
            }
            .accessibilityLabel("Script")
            .onChange(of: scrollTarget) {
                guard highlighting, progress.cues.indices.contains(progress.current) else { return }
                withAnimation(motion) {
                    reader.scrollTo(progress.current, anchor: UnitPoint(x: 0, y: 0.31))
                }
            }
        }
        .task(id: scrollTarget.retakeCount) {
            guard progress.retakeCount > 0 else {
                visibleRetake = nil
                return
            }
            withAnimation(motion) { visibleRetake = progress.retakeCue }
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled else { return }
            withAnimation(motion) { visibleRetake = nil }
        }
    }

    private func cue(at index: Int) -> some View {
        let cue = progress.cues[index]
        let state = progress.states[index]
        return VStack(alignment: .leading, spacing: 6) {
            Text(markedText(cue, state: highlighting ? state : nil))
                .font(.system(size: 27))
                .lineSpacing(10)
                .foregroundStyle(ink)
                .accessibilityValue(highlighting ? state.changes.map(description(for:)).joined(separator: ". ") : "")
            if highlighting {
                if visibleRetake == index {
                    Label("Retake detected", systemImage: "arrow.uturn.backward")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(muted)
                        .transition(.opacity)
                }
                if index == progress.current, let speech = progress.unalignedSpeech {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Unaligned speech")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(muted)
                        Text(verbatim: speech)
                            .font(.system(size: 15))
                    }
                }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, index > 0 && cue.startsParagraph ? 13 : 0)
        .animation(motion, value: progress.retakeCount)
    }

    private func markedText(_ cue: PromptProgress.Cue, state: PromptProgress.CueState?) -> AttributedString {
        var source = AttributedString(cue.text)
        guard let state else { return source }
        for index in state.spoken {
            let word = cue.wordRanges[index]
            guard let start = AttributedString.Index(word.lowerBound, within: source),
                  let end = AttributedString.Index(word.upperBound, within: source)
            else { continue }
            source[start..<end].foregroundColor = signal
        }
        guard !state.changes.isEmpty else { return source }
        var rendered = AttributedString()
        var cursor = source.startIndex
        for change in state.changes {
            guard let start = AttributedString.Index(change.range.lowerBound, within: source),
                  let end = AttributedString.Index(change.range.upperBound, within: source),
                  start >= cursor
            else { continue }
            rendered.append(AttributedString(source[cursor..<start]))
            if start < end {
                var deletion = AttributedString(source[start..<end])
                deletion.strikethroughStyle = .single
                deletion.foregroundColor = Color(red: 0.53, green: 0.15, blue: 0.13)
                deletion.backgroundColor = signal.opacity(0.12)
                rendered.append(deletion)
            }
            if !change.spoken.isEmpty {
                if needsSpace(rendered.characters.last, change.spoken.first) {
                    rendered.append(AttributedString(" "))
                }
                var addition = AttributedString(change.spoken)
                addition.foregroundColor = Color(red: 0.09, green: 0.34, blue: 0.18)
                addition.backgroundColor = Color(red: 0.85, green: 0.94, blue: 0.86)
                addition.underlineStyle = .single
                rendered.append(addition)
                if needsSpace(change.spoken.last, cue.text[change.range.upperBound...].first) {
                    rendered.append(AttributedString(" "))
                }
            }
            cursor = end
        }
        rendered.append(AttributedString(source[cursor...]))
        return rendered
    }

    private func needsSpace(_ left: Character?, _ right: Character?) -> Bool {
        [left, right].allSatisfy { character in
            guard let character, character.isLetter || character.isNumber else { return false }
            return String(character).range(of: #"\p{Han}"#, options: .regularExpression) == nil
        }
    }

    private func description(for change: PromptProgress.Change) -> String {
        if change.original.isEmpty { return "Added \(change.spoken)" }
        if change.spoken.isEmpty { return "Omitted \(change.original)" }
        return "Replaced \(change.original) with \(change.spoken)"
    }
}
