import RecorderCore
import SwiftUI

struct PromptReadingView: View {
    private struct ReadingLine: Equatable {
        let cue: Int
        let y: CGFloat
    }

    let snapshot: ReadingSnapshot
    private var progress: PromptProgress { snapshot.alignment }
    let highlighting: Bool
    let fontSize: CGFloat
    @Binding var manual: Bool
    var states: [Int: ParagraphState] = [:]
    var review: SegmentTimeline?
    var onListen: (Int) -> Void = { _ in }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var position = ScrollPosition(point: .zero)
    @State private var scrollTask: Task<Void, Never>?
    @State private var visibleCues: Set<Int> = []
    @State private var readingLine: ReadingLine?
    @State private var viewport: CGRect = .zero

    private var target: Int? {
        guard highlighting, !progress.cues.isEmpty,
              snapshot.current > 0 || !snapshot.reachedWords(in: 0).isEmpty || progress.retakeCount > 0
        else { return nil }
        return min(snapshot.current, progress.cues.count - 1)
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 3) {
                    ForEach(progress.cues.indices, id: \.self) { index in
                        cue(at: index)
                            .id(index)
                            .onAppear { visibleCues.insert(index) }
                            .onDisappear { visibleCues.remove(index) }
                    }
                }
                // Selectable macOS text bypasses TextRenderer during the sweep.
                .modifier(ManuscriptSelection(enabled: !highlighting))
                .padding(.vertical, 12)
                .padding(.horizontal, 22)
                .coordinateSpace(name: "manuscript")
            }
            .scrollPosition($position)
            .onScrollGeometryChange(for: CGRect.self) { $0.visibleRect } action: { _, rect in
                viewport = rect
            }
            .onScrollPhaseChange { _, phase in
                if highlighting && phase == .interacting { manual = true }
            }
            .accessibilityLabel("Script")
            .onChange(of: highlighting) { _, enabled in
                if !enabled { manual = false }
            }
            .onDisappear { scrollTask?.cancel() }
            .onChange(of: FollowRequest(target: target, line: readingLine, manual: manual)) { _, _ in
                scrollTask?.cancel()
                guard let target, !manual, viewport.height > 0 else { return }
                if let line = readingLine, line.cue == target {
                    scrollTask = Task { await follow(line) }
                } else if !visibleCues.contains(target) {
                    // Materialize a distant cue before measuring the active line.
                    reader.scrollTo(target, anchor: UnitPoint(x: 0, y: 0.32))
                }
            }
        }
    }

    private struct FollowRequest: Equatable {
        let target: Int?
        let line: ReadingLine?
        let manual: Bool
    }

    private func follow(_ line: ReadingLine) async {
        let relative = (line.y - viewport.minY) / viewport.height
        guard !(0.16...0.63).contains(relative) else { return }
        let start = viewport.minY
        let destination = max(0, line.y - viewport.height * 0.32)
        guard abs(destination - start) > 1 else { return }
        // A new reading line, a retake or a manual scroll cancels this task.
        // SwiftUI can defer scroll animations when the window is obscured.
        let clock = ContinuousClock()
        let began = clock.now
        while !Task.isCancelled {
            let time = min(1, Double((clock.now - began) / .milliseconds(220)))
            let fraction = reduceMotion ? 1 : time * time * (3 - 2 * time)
            position.scrollTo(y: start + (destination - start) * fraction)
            if fraction >= 1 { return }
            try? await Task.sleep(for: .milliseconds(16))
        }
    }

    private func cue(at index: Int) -> some View {
        let cue = progress.cues[index]
        let state = progress.states[index]
        let reached = highlighting ? snapshot.reachedWords(in: index) : []
        let active = index == target
        return FollowAlongText(
            cue: cue, spoken: reached.intersection(state.spoken),
            contextual: reached.subtracting(state.spoken), focus: active ? reached.max() ?? 0 : nil
        )
        .font(.system(size: fontSize))
        .lineSpacing(10)
        .foregroundStyle(ink)
        .opacity(progress.isRereadingEarlierParagraph && snapshot.read.contains(index) ? 0.72 : 1)
        .overlayPreferenceValue(Text.LayoutKey.self) { anchors in
            if active, let anchor = anchors.first,
               let line = anchor.layout.first(where: { line in
                   line.contains { $0[ReadingWord.self] != nil }
               }) {
                GeometryReader { proxy in
                    let center = proxy[anchor.origin].y + line.typographicBounds.rect.midY
                    Rectangle()
                        .fill(signal)
                        .frame(width: 3, height: fontSize)
                        .position(x: -15, y: center)
                        .accessibilityHidden(true)
                        .onGeometryChange(for: CGFloat.self) { geometry in
                            geometry.frame(in: .named("manuscript")).minY + center
                        } action: { y in
                            readingLine = ReadingLine(cue: index, y: y)
                        }
                }
                .allowsHitTesting(false)
            }
        }
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .topTrailing) {
            if cue.startsParagraph {
                Group {
                    if let state = states[index] {
                        Image(systemName: state == .ready ? "checkmark.circle" :
                              state == .editing ? "ellipsis.circle" : state == .retaking ? "arrow.uturn.backward" : "clock")
                            .foregroundStyle(state == .ready ? Color.green : muted)
                            .symbolEffect(.pulse, isActive: state == .editing && !reduceMotion)
                            .help(state.rawValue).accessibilityLabel(state.rawValue)
                    } else if let review {
                        let number = progress.cues[..<index].filter(\.startsParagraph).count
                        if review.paragraphRange(number) != nil {
                            Button { onListen(number) } label: {
                                Image(systemName: "play.circle").frame(width: 20, height: 24)
                            }.buttonStyle(.plain).foregroundStyle(muted)
                                .help("Review paragraph \(number + 1)").accessibilityLabel("Review paragraph \(number + 1)")
                        }
                    }
                }
                .font(.system(size: 13, weight: .medium))
                .frame(width: 20, height: 24)
                .offset(x: 20, y: 7 + max(0, (fontSize - 20) / 2))
            }
        }
        .padding(.top, index > 0 && cue.startsParagraph ? 13 : 0)
    }
}

private struct ManuscriptSelection: ViewModifier {
    let enabled: Bool

    func body(content: Content) -> some View {
        if enabled { content.textSelection(.enabled) }
        else { content.textSelection(.disabled) }
    }
}

private struct ReadingWord: TextAttribute {}

private struct FollowAlongText: View {
    private nonisolated static let fillDuration = 0.15

    let cue: PromptProgress.Cue
    let spoken: Set<Int>
    let contextual: Set<Int>
    let focus: Int?
    @Environment(\.colorSchemeContrast) private var contrast
    private var highlighted: Set<Int> { spoken.union(contextual) }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var fillStarts: [Int: Date] = [:]
    @State private var displayedSpoken: Set<Int>

    init(cue: PromptProgress.Cue, spoken: Set<Int>, contextual: Set<Int>, focus: Int?) {
        self.cue = cue
        self.spoken = spoken
        self.contextual = contextual
        self.focus = focus
        _displayedSpoken = State(initialValue: spoken.union(contextual))
    }

    var body: some View {
        let text = markedText()
        TimelineView(.animation(paused: fillStarts.isEmpty || reduceMotion)) { frame in
            text.textRenderer(FillRenderer(date: frame.date))
        }
        .onChange(of: highlighted) { previous, current in
            displayedSpoken = current
            guard !reduceMotion else { return }
            let now = Date.now
            fillStarts = fillStarts.filter {
                current.contains($0.key) && now.timeIntervalSince($0.value) < Self.fillDuration
            }
            if !previous.isSubset(of: current) { fillStarts.removeAll() }
            // Finish older words immediately after a large speech update.
            // The final three words sweep in order within a 200 ms budget.
            for (slot, index) in current.subtracting(previous).sorted().suffix(3).enumerated() {
                fillStarts[index] = now.addingTimeInterval(Double(slot) * 0.025)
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

    private func markedText() -> Text {
        var text = Text(verbatim: "")
        var start = cue.text.startIndex
        let visibleWords = reduceMotion ? highlighted : highlighted.intersection(displayedSpoken)
        for index in visibleWords.union([focus].compactMap { $0 }).sorted() {
            let range = cue.wordRanges[index]
            let intervening = Text(verbatim: String(cue.text[start..<range.lowerBound]))
            let plain = Text(verbatim: String(cue.text[range]))
            let word = index == focus ? plain.customAttribute(ReadingWord()) : plain
            let color = spoken.contains(index) || contrast == .increased ? signal : signal.opacity(0.82)
            let marked: Text
            if !visibleWords.contains(index) {
                marked = word
            } else if !reduceMotion, let began = fillStarts[index] {
                marked = word.customAttribute(FillStart(date: began, color: color))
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
        let color: Color
    }

    private struct FillRenderer: TextRenderer {
        let date: Date

        func draw(layout: Text.Layout, in context: inout GraphicsContext) {
            for line in layout {
                for run in line {
                    guard let fill = run[FillStart.self] else {
                        context.draw(run)
                        continue
                    }
                    let fraction = min(1, max(0, date.timeIntervalSince(fill.date) / fillDuration))
                    let bounds = run.typographicBounds.rect
                    // Draw each glyph once. A hard color stop partitions its alpha
                    // mask, so even translucent highlights have no ink beneath.
                    context.drawLayer { layer in
                        layer.draw(run)
                        layer.blendMode = .sourceIn
                        let gradient = Gradient(stops: [
                            .init(color: fill.color, location: 0),
                            .init(color: fill.color, location: fraction),
                            .init(color: ink, location: fraction),
                            .init(color: ink, location: 1)
                        ])
                        layer.fill(Path(bounds.insetBy(dx: -4, dy: -4)), with: .linearGradient(
                            gradient, startPoint: CGPoint(x: bounds.minX, y: 0),
                            endPoint: CGPoint(x: bounds.maxX, y: 0)
                        ))
                    }
                }
            }
        }
    }
}
