import Foundation
import RecorderCore

enum ParagraphState: String, Sendable {
    case retaking = "Retaking paragraph"
    case editing = "Editing paragraph"
    case ready = "Rough cut ready"
    case review = "Check after recording"
}

/// Non-destructive decisions, expressed on the same clock as the capture.
/// Finalization rechecks them against the closed file and its full noise profile.
struct ParagraphDraft: Encodable, Sendable {
    private enum CodingKeys: CodingKey { case revision, segment, pauses }
    let pass: SegmentTimeline.ParagraphPass?
    let revision: Int
    let segment: SegmentTimeline.Segment
    let pauses: [PromptProgress.CaptureSpan]

    static func make(planner: SegmentTimeline.Planner, index: Int, revision: Int,
                     energy: AudioEnergy, speech: [PromptProgress.CaptureSpan]) -> Self? {
        var copy = planner
        let plan = copy.finish(durationMs: energy.capturedMs)
        let raw = plan.segments[index]
        let earliest = raw.cuts.map(\.startMs).min() ?? Int.max
        guard plan.timingVerified, raw.completed, let span = raw.boundary,
              span.endMs <= energy.capturedMs,
              let boundaries = energy.boundaries(durationMs: energy.capturedMs, fromMs: max(0, min(earliest, span.startMs) - 1500))
        else { return nil }
        let verified = plan.verifyingSplices(with: boundaries)
        let segment = verified.segments[index]
        guard segment.cuts.count == raw.cuts.count,
              segment.replacement != nil || raw.replacement == nil,
              segment.sentenceReplacements?.count == raw.sentenceReplacements?.count,
              segment.retakes == 0 || !segment.cuts.isEmpty || segment.replacement != nil ||
                !(segment.sentenceReplacements ?? []).isEmpty else { return nil }
        let trimmed = verified.shorteningPauses(with: boundaries, speech: speech)
        let ranges = segment.replacement?.renditions.suffix(1).map { $0 } ?? [span]
        let pauses = (trimmed.pauseCuts ?? []).filter { cut in
            ranges.contains { $0.startMs < cut.startMs && cut.endMs < $0.endMs }
        }
        return Self(pass: plan.paragraphPass(index, verified: verified, boundaries: boundaries),
                    revision: revision, segment: segment, pauses: pauses)
    }
}
