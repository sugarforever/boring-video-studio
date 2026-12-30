@preconcurrency import AVFoundation
import SwiftUI

struct AudioReview: View {
    let player: AVPlayer
    let durationMs: Int
    @State private var playing = false
    @State private var scrubPosition: Double?
    @State private var peaks: [CGFloat] = []

    private var duration: Double { Double(max(0, durationMs)) / 1000 }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.1)) { _ in
            let time = player.currentTime().seconds
            let position = scrubPosition ?? (time.isFinite ? min(duration, max(0, time)) : 0)
            VStack(spacing: 6) {
                waveform(fraction: duration > 0 ? position / duration : 0)
                    .frame(height: 37)
                Slider(value: Binding(
                    get: { position },
                    set: { value in
                        if scrubPosition != nil { scrubPosition = value } else { seek(value) }
                    }
                ), in: 0...max(0.001, duration), onEditingChanged: { editing in
                    if editing {
                        scrubPosition = position
                    } else if let scrubPosition {
                        seek(scrubPosition)
                        self.scrubPosition = nil
                    }
                }) { Text("Playback position") }
                    .labelsHidden()
                    .controlSize(.small)
                    .disabled(duration == 0)
                    .accessibilityValue("\(displayDuration(Int(position * 1000))) of \(displayDuration(durationMs))")

                HStack(spacing: 6) {
                    Text(displayDuration(Int(position * 1000)))
                        .frame(maxWidth: .infinity, alignment: .leading)
                    ToolbarButton(title: "Replay from Start", symbol: "arrow.counterclockwise", iconOnly: true) {
                        seek(0)
                        player.play()
                    }
                    ToolbarButton(title: playing ? "Pause Playback" : "Play Audio",
                                  symbol: playing ? "pause.fill" : "play.fill", iconOnly: true) {
                        if playing { player.pause() } else { player.play() }
                    }
                    Text(displayDuration(durationMs))
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
                .font(.system(size: 12).monospacedDigit())
                .foregroundStyle(muted)
            }
        }
        .padding(11)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onReceive(player.publisher(for: \.timeControlStatus)) { status in
            playing = status != .paused
        }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime, object: player.currentItem)) { _ in
            player.pause()
            seek(0)
        }
        .task {
            guard duration > 0, let url = (player.currentItem?.asset as? AVURLAsset)?.url else { return }
            let work = Task.detached(priority: .utility) {
                try await PlaybackWaveform.peaks(at: url, duration: duration)
            }
            let result = await withTaskCancellationHandler {
                try? await work.value
            } onCancel: {
                work.cancel()
            }
            if !Task.isCancelled, let result { peaks = result }
        }
        .background(.white.opacity(0.55))
        .overlay(Rectangle().strokeBorder(grid, lineWidth: 1).allowsHitTesting(false))
    }

    private func seek(_ seconds: Double) {
        player.seek(to: CMTime(seconds: seconds, preferredTimescale: 1000))
    }

    private func waveform(fraction: Double) -> some View {
        Canvas { context, size in
            let middle = size.height / 2
            guard !peaks.isEmpty else {
                context.fill(Path(CGRect(x: 0, y: middle, width: size.width, height: 1)), with: .color(grid))
                return
            }
            let stride = size.width / CGFloat(peaks.count)
            for (index, peak) in peaks.enumerated() {
                let x = stride * (CGFloat(index) + 0.5)
                let height = max(2, peak * (size.height - 2))
                let width = max(1, stride * 0.55)
                let bar = CGRect(x: x - width / 2, y: middle - height / 2, width: width, height: height)
                let played = x <= size.width * fraction
                context.fill(Path(bar), with: .color(played ? signal : muted.opacity(0.58)))
            }
        }
        .accessibilityHidden(true)
    }
}

private enum PlaybackWaveform {
    static func peaks(at url: URL, duration: Double) async throws -> [CGFloat] {
        let binCount = 72
        var peaks = [Float](repeating: 0, count: binCount)
        let stream = try await PromptSpeech.sourceAudio(at: url, floatPCM: true)
        for try await input in stream {
            try Task.checkCancellation()
            let audio = input.buffer
            guard let start = input.bufferStartTime?.seconds, start.isFinite,
                  let samples = audio.floatChannelData, audio.format.sampleRate > 0 else { continue }
            let sampleRate = audio.format.sampleRate
            for frame in stride(from: 0, to: Int(audio.frameLength), by: 4) {
                let time = start + Double(frame) / sampleRate
                let index = min(binCount - 1, max(0, Int(time / duration * Double(binCount))))
                for channel in 0..<Int(audio.format.channelCount) {
                    let sample = abs(samples[channel][frame * audio.stride])
                    if sample.isFinite { peaks[index] = max(peaks[index], sample) }
                }
            }
        }
        let maxPeak = max(0.02, peaks.max() ?? 0)
        return peaks.map { CGFloat(sqrt($0 / maxPeak)) }
    }
}
