import AVFoundation
import RecorderCore
import SwiftUI

@MainActor
func reviewPlayer(url: URL, replacing previous: AVPlayer?, map: ReviewMap, edited: Bool) -> AVPlayer {
    let next = AVPlayer(url: url)
    guard let previous else {
        next.play()
        return next
    }
    let playing = previous.timeControlStatus != .paused
    let time = previous.currentTime().seconds
    previous.pause()
    let target = map.convert(time.isFinite ? Int((time * 1000).rounded()) : 0, toEdited: edited)
    next.seek(to: CMTime(value: Int64(target), timescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero)
    if playing { next.play() }
    return next
}

/// Audition the incoming side of each join at the same location in either version.
struct JoinReview: View {
    let player: AVPlayer
    let map: ReviewMap
    let edited: Bool
    @State private var selected: Int?
    @State private var audition: Task<Void, Never>?

    var body: some View {
        if !map.joins.isEmpty {
            HStack(spacing: 6) {
                ToolbarButton(title: "Previous Cut", symbol: "backward.end.fill", iconOnly: true) {
                    listen((selected ?? map.joins.count) - 1)
                }
                Text(selected.map { "Cut \($0 + 1) / \(map.joins.count)" } ?? "Cuts · \(map.joins.count)")
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .frame(maxWidth: .infinity)
                ToolbarButton(title: "Replay Cut", symbol: "waveform", iconOnly: true) {
                    listen(selected ?? 0)
                }
                ToolbarButton(title: "Next Cut", symbol: "forward.end.fill", iconOnly: true) {
                    listen((selected ?? -1) + 1)
                }
            }
            .onDisappear { audition?.cancel() }
            .onChange(of: player) { audition?.cancel() }
        }
    }

    private func listen(_ index: Int) {
        audition?.cancel()
        let number = (index + map.joins.count) % map.joins.count
        selected = number
        let cut = map.joins[number]
        let center = edited ? cut : map.convert(cut, toEdited: false)
        let start = CMTime(value: Int64(max(0, center - 1500)), timescale: 1000)
        let end = Double(center + 1500) / 1000
        player.pause()
        audition = Task { @MainActor in
            guard await player.seek(to: start, toleranceBefore: .zero, toleranceAfter: .zero),
                  !Task.isCancelled else { return }
            player.play()
            while !Task.isCancelled, player.timeControlStatus != .paused {
                let position = player.currentTime().seconds
                guard position >= start.seconds - 0.1, position < end + 0.15 else { return }
                if position >= end {
                    player.pause()
                    return
                }
                try? await Task.sleep(for: .milliseconds(25))
            }
        }
    }
}
