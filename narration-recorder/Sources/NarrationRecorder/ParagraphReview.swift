import AVKit
import RecorderCore
import SwiftUI

struct ParagraphReview: View {
    let timeline: SegmentTimeline
    let index: Int
    let range: PromptProgress.CaptureSpan
    let edited: URL
    let original: URL
    let analysis: EditAnalysis
    let mode: RecordingMode
    @Environment(\.dismiss) private var dismiss
    @State private var player = AVPlayer()
    @State private var start = 0.0
    @State private var end = 0.0
    @State private var saving = false
    @State private var error: String?
    @State private var playback: Task<Void, Never>?

    private var length: Double { Double(range.endMs - range.startMs) / 1000 }
    private var revision: SegmentTimeline? {
        timeline.removing(.init(startMs: range.startMs + Int((start * 1000).rounded()),
                                endMs: range.startMs + Int((end * 1000).rounded())), inParagraph: index)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Paragraph \(index + 1)").font(.headline)
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            ScrollView {
                Text(timeline.segments[index].script).font(.system(size: 18)).lineSpacing(6)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }.frame(height: 102)
            if mode == .video { VideoPlayer(player: player).frame(height: 210) }
            TimelineView(.periodic(from: .now, by: 0.1)) { _ in
                let t = player.currentTime().seconds - Double(range.startMs) / 1000
                HStack {
                    Button { play(0, length) } label: { Label("Paragraph", systemImage: "play.fill") }
                    Button { stop() } label: { Image(systemName: "pause.fill") }.help("Pause")
                    Spacer()
                    Text(String(format: "%.2f / %.2f s", t.isFinite ? max(0, t) : 0, length)).monospacedDigit()
                }
            }
            Divider()
            Text("Remove a repeat").font(.headline)
            marker("From", value: $start)
            marker("To", value: $end)
            HStack {
                Button("Listen to Selection") { play(start, end) }.disabled(start >= end)
                Button("Preview Join") { play(max(0, start - 2), min(length, end + 2), skip: true) }
                    .disabled(revision == nil)
                Spacer()
                Button("Export Copy") { export() }.disabled(revision == nil).buttonStyle(.borderedProminent)
            }
            Text("Exports the full recording with this selection removed. Original and Edited stay unchanged.")
                .font(.caption).foregroundStyle(.secondary)
            if let error { Text(error).foregroundStyle(.red) }
        }
        .padding(24).frame(width: 520).disabled(saving).interactiveDismissDisabled(saving)
        .onAppear {
            player.replaceCurrentItem(with: AVPlayerItem(url: edited))
            play(0, length)
        }
        .onDisappear { stop() }
    }

    private func marker(_ label: String, value: Binding<Double>) -> some View {
        HStack {
            Button(label) {
                let t = player.currentTime().seconds - Double(range.startMs) / 1000
                if t.isFinite { value.wrappedValue = min(length, max(0, t)) }
            }.frame(width: 56).help("Set to playhead")
            Slider(value: value, in: 0...length) { Text(label) }.labelsHidden()
            Text(String(format: "%.2f s", value.wrappedValue)).monospacedDigit().frame(width: 78)
        }
    }

    private func stop() { playback?.cancel(); player.pause() }

    private func play(_ from: Double, _ to: Double, skip: Bool = false) {
        stop()
        let parts = skip ? [(from, start), (end, to)] : [(from, to)]
        playback = Task { @MainActor in
            for (a, b) in parts where b > a {
                let base = Double(range.startMs) / 1000
                let until = CMTime(seconds: base + b, preferredTimescale: 48000)
                player.currentItem?.forwardPlaybackEndTime = until
                guard await player.seek(to: CMTime(seconds: base + a, preferredTimescale: 48000),
                                        toleranceBefore: .zero, toleranceAfter: .zero), !Task.isCancelled else { return }
                player.play()
                while !Task.isCancelled && player.currentTime().seconds < until.seconds - 0.005 {
                    if player.status == .failed || player.timeControlStatus == .paused { return }
                    try? await Task.sleep(for: .milliseconds(15))
                }
                guard !Task.isCancelled else { return }
            }
        }
    }

    private func export() {
        guard let revision else { return }
        stop()
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Export Here"
        guard panel.runModal() == .OK, let folder = panel.url else { return }
        let destination = folder.appendingPathComponent("Narration-\(UUID().uuidString.prefix(8))")
        saving = true
        Task {
            defer { saving = false }
            do {
                let file = try await Task.detached(priority: .utility) { [original, mode, analysis] in
                    let source = original.deletingLastPathComponent()
                    try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: false)
                    let output = destination.appendingPathComponent("Edited").appendingPathExtension(original.pathExtension)
                    let duration = try await EditedMedia.export(original: original, output: output, mode: mode,
                        timeline: revision, camera: mode == .video ? try CameraEffects.load(in: source) : nil)
                    try JSONEncoder().encode(revision).write(to: destination.appendingPathComponent("timeline.json"))
                    if revision.timingVerified, let data = try? Data(contentsOf: source.appendingPathComponent(analysis.transcriptName)),
                       let captions = try? revision.playbackTranscript(from: data, durationMs: duration), !captions.isEmpty {
                        try? captions.write(to: destination.appendingPathComponent("captions.jsonl"), options: .atomic)
                    }
                    return output
                }.value
                NSWorkspace.shared.activateFileViewerSelecting([file])
            } catch { self.error = error.localizedDescription }
        }
    }
}
