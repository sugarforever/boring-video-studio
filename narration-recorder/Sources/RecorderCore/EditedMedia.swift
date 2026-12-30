import AVFoundation
import Foundation

public enum EditedMedia {
    public static func export(
        original: URL, output: URL, mode: RecordingMode, timeline: SegmentTimeline,
        camera: CameraRenderer? = nil
    ) async throws -> Int {
        let kept = timeline.retained
        guard let duration = timeline.durationMs, !kept.isEmpty else {
            throw RecorderError.invalidTake("The edit timeline has no playable media.")
        }
        if camera == nil, kept == [.init(startMs: 0, endMs: duration)] {
            try FileManager.default.copyItem(at: original, to: output)
            return duration
        }

        switch mode {
        case .audio:
            return try exportWave(original: original, output: output, kept: kept, duration: duration)
        case .video:
            let composition = AVMutableComposition()
            let asset = AVURLAsset(url: original)
            let assetDuration = try await asset.load(.duration)
            var tracks: [(source: AVAssetTrack, target: AVMutableCompositionTrack)] = []
            for media in [AVMediaType.video, .audio] {
                guard let track = try await asset.loadTracks(withMediaType: media).first,
                      let target = composition.addMutableTrack(withMediaType: media, preferredTrackID: kCMPersistentTrackID_Invalid)
                else { throw RecorderError.invalidTake("The original media tracks are unavailable.") }
                if media == .video {
                    let transform = try await track.load(.preferredTransform)
                    let size = try await track.load(.naturalSize)
                    let displayBounds = CGRect(origin: .zero, size: size).applying(transform).standardized
                    composition.naturalSize = displayBounds.size
                    target.preferredTransform = transform.concatenating(
                        CGAffineTransform(translationX: -displayBounds.minX, y: -displayBounds.minY)
                    )
                }
                tracks.append((track, target))
            }

            // Give both tracks the same source interval and output start for
            // every edit. Keep the recorded offset, including at a retake join.
            var cursor = CMTime.zero
            for span in kept {
                let start = CMTime(value: Int64(span.startMs), timescale: 1000)
                let end = span.endMs == duration ? assetDuration : CMTime(value: Int64(span.endMs), timescale: 1000)
                let range = CMTimeRange(start: start, end: end)
                for (source, target) in tracks {
                    try target.insertTimeRange(range, of: source, at: cursor)
                }
                cursor = cursor + range.duration
            }
            guard let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
                throw RecorderError.invalidTake("Video export is unavailable.")
            }
            // Render continuously across joins. Otherwise AVFoundation can
            // emit an edit list with preroll packets from each source clip,
            // which some downstream players interpret inconsistently.
            if let camera {
                exporter.videoComposition = try await AVVideoComposition(applyingFiltersTo: composition) { request in
                    let image = try camera.render(request.sourceImage)
                    return AVCIImageFilteringResult(resultImage: image, ciContext: CameraRenderer.context)
                }
            } else {
                exporter.videoComposition = try await AVVideoComposition.videoComposition(withPropertiesOf: composition)
            }
            let audioMix = AVMutableAudioMix()
            let audioParameters = AVMutableAudioMixInputParameters(track: tracks.last?.target)
            audioParameters.setVolume(1, at: .zero)
            audioMix.inputParameters = [audioParameters]
            exporter.audioMix = audioMix
            try await exporter.export(to: output, as: .mov)
            let exported = try await AVURLAsset(url: output).load(.duration)
            guard let milliseconds = Int(exactly: (exported.seconds * 1000).rounded()), milliseconds > 0 else {
                throw RecorderError.invalidTake("The edited video has no duration.")
            }
            return milliseconds
        }
    }

    private static func exportWave(
        original: URL, output: URL, kept: [PromptProgress.CaptureSpan], duration: Int
    ) throws -> Int {
        let reader = try AVAudioFile(forReading: original)
        let format = reader.processingFormat
        let writer = try AVAudioFile(
            forWriting: output, settings: reader.fileFormat.settings,
            commonFormat: format.commonFormat, interleaved: format.isInterleaved
        )
        defer { writer.close() }
        let block: AVAudioFrameCount = 8192
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: block) else {
            throw RecorderError.invalidTake("Could not allocate an audio buffer.")
        }
        var writtenFrames: AVAudioFramePosition = 0
        for span in kept {
            reader.framePosition = min(reader.length, AVAudioFramePosition((Double(span.startMs) * format.sampleRate / 1000).rounded()))
            let end = span.endMs == duration ? reader.length
                : min(reader.length, AVAudioFramePosition((Double(span.endMs) * format.sampleRate / 1000).rounded()))
            while reader.framePosition < end {
                try Task.checkCancellation()
                let count = AVAudioFrameCount(min(AVAudioFramePosition(block), end - reader.framePosition))
                try reader.read(into: buffer, frameCount: count)
                guard buffer.frameLength > 0 else { throw RecorderError.invalidTake("The original WAV ended early.") }
                try writer.write(from: buffer)
                writtenFrames += AVAudioFramePosition(buffer.frameLength)
            }
        }
        guard writtenFrames > 0 else { throw RecorderError.invalidTake("The edited audio has no frames.") }
        return Int((Double(writtenFrames) * 1000 / format.sampleRate).rounded())
    }
}
