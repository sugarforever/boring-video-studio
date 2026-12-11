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
    @State private var lastScrolledRetake = 0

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
            .task(id: scrollTarget) {
                guard highlighting else { return }
                let detected = scrollTarget.retakeCount > lastScrolledRetake
                lastScrolledRetake = scrollTarget.retakeCount
                let retake = progress.firstRetakeCueInUpdate ?? progress.retakeCue
                let target = detected ? retake ?? progress.current : progress.current
                guard progress.cues.indices.contains(target) else { return }
                withAnimation(motion) { reader.scrollTo(target, anchor: UnitPoint(x: 0, y: 0.31)) }
                // A single speech update can contain an entire reread.
                if target != progress.current, !progress.isRereadingEarlierParagraph,
                   progress.cues.indices.contains(progress.current) {
                    try? await Task.sleep(for: .seconds(1))
                    guard !Task.isCancelled else { return }
                    withAnimation(motion) { reader.scrollTo(progress.current, anchor: UnitPoint(x: 0, y: 0.31)) }
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if highlighting, let speech = progress.unalignedSpeech {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Unaligned speech")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(muted)
                    Text(verbatim: speech)
                        .font(.system(size: 13))
                        .lineLimit(2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 24)
                .padding(.vertical, 9)
                .background(.regularMaterial)
                .overlay(alignment: .top) { Divider() }
            }
        }
        .task(id: scrollTarget.retakeCount) {
            guard progress.retakeCount > 0 else {
                visibleRetake = nil
                return
            }
            withAnimation(motion) { visibleRetake = progress.firstRetakeCueInUpdate ?? progress.retakeCue }
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled else { return }
            withAnimation(motion) { visibleRetake = nil }
        }
    }

    private func cue(at index: Int) -> some View {
        let cue = progress.cues[index]
        let state = progress.states[index]
        return VStack(alignment: .leading, spacing: 6) {
            FollowAlongText(
                cue: cue, spoken: highlighting ? state.spoken : [], contextual: highlighting ? state.contextual : []
            )
                .font(.system(size: 27))
                .lineSpacing(10)
                .foregroundStyle(ink)
            if highlighting {
                if visibleRetake == index {
                    Label("Retake detected", systemImage: "arrow.uturn.backward")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(muted)
                        .transition(.opacity)
                }
                if !state.changes.isEmpty {
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(Array(state.changes.enumerated()), id: \.offset) { _, change in
                            Text(changeNote(change))
                                .font(.system(size: 13))
                                .foregroundStyle(muted)
                                .accessibilityLabel(description(for: change))
                        }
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

    private func changeNote(_ change: PromptProgress.Change) -> AttributedString {
        if change.spoken.isEmpty { return AttributedString("Not recognized: \(change.original)") }
        if change.requiresReview { return AttributedString("Heard \(change.spoken) · Script \(change.original)") }
        var note = AttributedString()
        if !change.original.isEmpty {
            var original = AttributedString(change.original)
            original.strikethroughStyle = .single
            note.append(original)
        }
        if !change.spoken.isEmpty {
            note.append(AttributedString(change.original.isEmpty ? "+ " : " → "))
            var spoken = AttributedString(change.spoken)
            spoken.foregroundColor = Color(red: 0.09, green: 0.34, blue: 0.18)
            note.append(spoken)
        }
        return note
    }

    private func description(for change: PromptProgress.Change) -> String {
        if change.original.isEmpty { return "Added \(change.spoken)" }
        if change.spoken.isEmpty { return "Not recognized: \(change.original)" }
        if change.requiresReview { return "Heard \(change.spoken). Script says \(change.original)." }
        return "Replaced \(change.original) with \(change.spoken)"
    }
}

private struct FollowAlongText: View {
    private nonisolated static let fillDuration = 0.18

    let cue: PromptProgress.Cue
    let spoken: Set<Int>
    let contextual: Set<Int>
    private var highlighted: Set<Int> { spoken.union(contextual) }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var fillStarts: [Int: Date] = [:]
    @State private var displayedSpoken: Set<Int>

    init(cue: PromptProgress.Cue, spoken: Set<Int>, contextual: Set<Int>) {
        self.cue = cue
        self.spoken = spoken
        self.contextual = contextual
        _displayedSpoken = State(initialValue: spoken.union(contextual))
    }

    var body: some View {
        markedText(overlay: false)
            .overlay {
                if !fillStarts.isEmpty, !reduceMotion {
                    let text = markedText(overlay: true)
                    TimelineView(.animation) { frame in
                        text.textRenderer(FillRenderer(date: frame.date))
                    }
                    .textSelection(.disabled)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                }
            }
        .onChange(of: highlighted) { previous, current in
            displayedSpoken = current
            guard !reduceMotion else { return }
            let now = Date.now
            fillStarts = fillStarts.filter {
                current.contains($0.key) && now.timeIntervalSince($0.value) < Self.fillDuration
            }
            for index in current.subtracting(previous) {
                fillStarts[index] = now
            }
        }
        .onChange(of: reduceMotion) { _, enabled in
            if enabled { fillStarts.removeAll() }
        }
        .task(id: fillStarts) {
            guard let latest = fillStarts.values.max() else { return }
            let remaining = Self.fillDuration - Date.now.timeIntervalSince(latest)
            if remaining > 0 { try? await Task.sleep(for: .seconds(remaining)) }
            guard !Task.isCancelled else { return }
            fillStarts.removeAll()
        }
    }

    private func markedText(overlay: Bool) -> Text {
        var text = Text(verbatim: "")
        var start = cue.text.startIndex
        let visibleWords = reduceMotion ? highlighted : highlighted.intersection(displayedSpoken)
        for index in visibleWords.sorted() {
            let range = cue.wordRanges[index]
            let intervening = Text(verbatim: String(cue.text[start..<range.lowerBound]))
            let word = Text(verbatim: String(cue.text[range]))
            let color = spoken.contains(index) ? signal : signal.opacity(0.73)
            let marked: Text
            if !reduceMotion, let began = fillStarts[index] {
                marked = overlay
                    ? word.foregroundColor(color).customAttribute(FillStart(date: began))
                    : word
            } else {
                marked = word.foregroundColor(color)
            }
            text = Text("\(text)\(intervening)\(marked)")
            start = range.upperBound
        }
        let tail = Text(verbatim: String(cue.text[start...]))
        return Text("\(text)\(tail)")
    }

    private struct FillStart: TextAttribute {
        let date: Date
    }

    private struct FillRenderer: TextRenderer {
        let date: Date

        func draw(layout: Text.Layout, in context: inout GraphicsContext) {
            for line in layout {
                for run in line {
                    guard let began = run[FillStart.self]?.date else { continue }
                    let fraction = min(1, max(0, date.timeIntervalSince(began) / fillDuration))
                    guard fraction > 0 else { continue }
                    if fraction == 1 {
                        context.draw(run)
                    } else {
                        let bounds = run.typographicBounds.rect.insetBy(dx: -1, dy: -2)
                        var clipped = context
                        clipped.clip(to: Path(CGRect(
                            x: bounds.minX, y: bounds.minY, width: bounds.width * fraction, height: bounds.height
                        )))
                        clipped.draw(run)
                    }
                }
            }
        }
    }
}
