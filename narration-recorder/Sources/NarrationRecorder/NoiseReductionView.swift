import AVKit
import RecorderCore
import SwiftUI

struct NoiseReductionView: View {
    let store: SessionStore
    let take: RecordingTake
    let edit: EditedTake?
    let approve: (UUID) throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var scan: [NoiseReduction.Block] = []
    @State private var regions: [Range<Int>] = []
    @State private var start = 0.0
    @State private var end = 0.0
    @State private var strength = 94.0
    @State private var wholeTake = true
    @State private var busy = true
    @State private var failure: String?
    @State private var result: NoiseReduction.Report?
    @State private var version = UUID()
    @State private var player = AVPlayer()
    @State private var sampleKey: Int?
    @State private var heard = Set<Int>()

    private var original: URL { store.directory.appendingPathComponent(take.media) }
    private var baseline: URL { store.directory.appendingPathComponent(edit?.media ?? take.media) }
    private var folder: URL { original.deletingLastPathComponent() }
    private var output: URL { folder.appendingPathComponent("repair-" + version.uuidString) }
    private var duration: Double { Double(scan.last?.end ?? 0) / 48000 }
    private var selection: Range<Int>? {
        guard start >= 0, end <= duration, start <= end else { return nil }
        let a = Int((start * 48000).rounded()), b = Int((end * 48000).rounded())
        guard a >= 0, b <= (scan.last?.end ?? 0), b - a >= 2400, !regions.contains(where: { $0.overlaps(a..<b) }) else { return nil }
        return a..<b
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            HStack {
                Text("Noise Reduction").font(.title2.bold())
                Text(edit == nil ? "Original" : "Edited").foregroundStyle(muted)
                Spacer()
                Button("Close") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            if busy {
                ProgressView(scan.isEmpty ? "Scanning audio…" : "Reducing background noise on this Mac…")
                    .frame(maxWidth: .infinity, minHeight: 140)
            } else if let result {
                review(result)
            } else if !scan.isEmpty {
                controls
            }
            if let failure { Text(failure).foregroundStyle(signal).textSelection(.enabled) }
        }
        .padding(24).frame(width: 560).background(paper).foregroundStyle(ink)
        .disabled(busy).interactiveDismissDisabled(busy)
        .task {
            let file = baseline
            defer { busy = false }
            do {
                scan = try await Task.detached(priority: .utility) { try NoiseReduction.scan(file) }.value
                end = duration
            } catch { failure = error.localizedDescription }
        }
        .onReceive(player.publisher(for: \.timeControlStatus)) { state in
            if state == .playing, let sampleKey { heard.insert(sampleKey) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemFailedToPlayToEndTime)) { event in
            if event.object as? AVPlayerItem === player.currentItem { failure = "Could not play this sample." }
        }
        .onDisappear { player.pause() }
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 12) {
            Picker("Apply to", selection: $wholeTake) {
                Text("Entire take").tag(true)
                Text("Regions").tag(false)
            }.pickerStyle(.segmented).labelsHidden()
                .onChange(of: wholeTake) { _, _ in player.pause() }
            if wholeTake {
                Text("Reduce background noise across the recording. Compare the voice before saving.")
                    .font(.callout).foregroundStyle(muted)
            } else {
                regionControls
            }
            Divider()
            HStack {
                Text("Strength")
                Slider(value: $strength, in: 1...100, step: 1).labelsHidden()
                Text("\(Int(strength))%").monospacedDigit()
                Button("Denoise") { repair() }.buttonStyle(.borderedProminent).tint(signal)
                    .disabled(!wholeTake && regions.isEmpty && selection == nil)
            }
            Text(wholeTake ? "Lower the strength if speech sounds unnatural." : regions.isEmpty ? "Denoise the selection, or add multiple regions." :
                 "Only the \(regions.count) added regions will change.").font(.caption).foregroundStyle(muted)
        }
    }

    @ViewBuilder private var regionControls: some View {
        Text("Quiet level · dBFS").font(.headline)
        Text("Higher bars can indicate noise. Listen before choosing a region.")
            .font(.callout).foregroundStyle(muted)
        ScrollView(.horizontal) {
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(scan, id: \.start) { block in
                    Button {
                        start = Double(block.start) / 48000
                        end = Double(block.end) / 48000
                        play(baseline, from: start, to: end)
                    } label: {
                        VStack(spacing: 4) {
                            Text(String(format: "%.0f", block.levels.quiet))
                            Rectangle().fill(muted).frame(width: 32, height: max(2, 75 + block.levels.quiet))
                            Text(displayDuration(block.start / 48))
                        }.font(.caption.monospacedDigit()).frame(minWidth: 42)
                    }.buttonStyle(.plain).help("Select and play this interval")
                }
            }
        }.frame(height: 110)
        marker("From", $start)
        marker("To", $end)
        HStack {
            Button("Listen", systemImage: "play.fill") { play(baseline, from: start, to: end) }.disabled(start >= end)
            Button("Stop", systemImage: "stop.fill") { player.pause() }
            Spacer()
            Button("Add region", systemImage: "plus") {
                if let selection { regions.append(selection); regions.sort { $0.lowerBound < $1.lowerBound } }
            }.disabled(selection == nil)
        }
        if !regions.isEmpty {
            ScrollView(.horizontal) {
                HStack {
                    ForEach(regions, id: \.lowerBound) { range in
                        Button(label(range), systemImage: "xmark.circle") { regions.removeAll { $0 == range } }
                    }
                }
            }.frame(height: 32)
        }
    }

    private func marker(_ title: String, _ value: Binding<Double>) -> some View {
        HStack {
            Text(title).frame(width: 40, alignment: .leading)
            Slider(value: value, in: 0...duration) { Text(title) }.labelsHidden()
            TextField(title, value: value, format: .number.precision(.fractionLength(3)))
                .monospacedDigit().frame(width: 80).onChange(of: value.wrappedValue) { _, time in
                    value.wrappedValue = min(duration, max(0, time))
                }
            Text("s")
        }
    }

    private func label(_ span: Range<Int>) -> String {
        String(format: "%.2f – %.2f s", Double(span.lowerBound)/48000, Double(span.upperBound)/48000)
    }

    private func review(_ report: NoiseReduction.Report) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Compare the same passages. Check consonants, breaths and transitions.").foregroundStyle(muted)
            ScrollView {
                ForEach(report.regions.indices, id: \.self) { i in
                    let r = report.regions[i]
                    HStack {
                        VStack(alignment: .leading) {
                            Text(label(r.start..<r.end)).monospacedDigit()
                            Text(String(format: "Quiet  %.1f → %.1f dBFS", r.before.quiet, r.after.quiet))
                                .font(.caption).foregroundStyle(muted)
                            if r.usedTrackGain { Text("Level matched to full take").font(.caption) }
                        }
                        Spacer()
                        ForEach(["before", "after"], id: \.self) { side in
                            let key = i * 2 + (side == "after" ? 1 : 0)
                            Button(side.capitalized, systemImage: heard.contains(key) ? "checkmark" : "play.fill") {
                                play(output.appendingPathComponent("ab/\(i + 1)-\(side).wav"), key: key)
                            }
                        }
                    }.padding(.vertical, 6)
                    Divider()
                }
            }.frame(height: min(230, CGFloat(report.regions.count * 75)))
            HStack {
                Button("Full preview") { play(output.appendingPathComponent("narration.edited.wav")) }
                Button("Stop") { player.pause() }
                Button("Files") { NSWorkspace.shared.open(output) }
                Spacer()
                Button("Adjust") { player.pause(); result = nil; failure = nil }
                Button("Use Cleaned") {
                    do { player.pause(); try approve(version); dismiss() }
                    catch { failure = error.localizedDescription }
                }.disabled(heard.count < report.regions.count * 2).buttonStyle(.borderedProminent).tint(signal)
            }
            Text("Listen to both samples for each region before choosing Cleaned. Sending is a separate step.")
                .font(.caption).foregroundStyle(muted)
        }
    }

    private func play(_ url: URL, from: Double = 0, to: Double? = nil, key: Int? = nil) {
        player.pause()
        sampleKey = key
        let item = AVPlayerItem(url: url)
        if let to { item.forwardPlaybackEndTime = CMTime(seconds: to, preferredTimescale: 48000) }
        player.replaceCurrentItem(with: item)
        player.seek(to: CMTime(seconds: from, preferredTimescale: 48000), toleranceBefore: .zero, toleranceAfter: .zero)
        player.play()
    }

    private func repair() {
        player.pause()
        version = UUID()
        heard.removeAll()
        failure = nil
        busy = true
        let spans = wholeTake ? [0..<(scan.last?.end ?? 0)] : (regions.isEmpty ? [selection].compactMap { $0 } : regions)
        let timeline = edit.map { folder.appendingPathComponent($0.selectedAnalysis.timelineName) }
        let job = Task.detached(priority: .utility) { [original, baseline, output, strength] in
            let plan = try timeline.map { try JSONDecoder().decode(SegmentTimeline.self, from: Data(contentsOf: $0)) }
            return try NoiseReduction.repair(original: original, baseline: baseline, plan: plan,
                                        regions: spans, dryMix: (100 - strength) / 100, output: output)
        }
        Task {
            defer { busy = false }
            do { result = try await job.value }
            catch { failure = error.localizedDescription }
        }
    }
}
