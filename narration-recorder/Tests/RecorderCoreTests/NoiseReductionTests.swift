import Foundation
import XCTest
@testable import RecorderCore

final class NoiseReductionTests: XCTestCase {
    func testScanIncludesShortTailAndUsesBaselineWindows() throws {
        let signal = [Float](repeating: 0.125, count: 480000) + [0.001]
        let blocks = NoiseReduction.scan(signal)
        XCTAssertEqual(blocks.count, 2)
        XCTAssertEqual(blocks[1].end, 480001)
        XCTAssertEqual(blocks[1].levels.quiet, -60, accuracy: 0.01)
        XCTAssertNil(blocks[1].levels.speech)
        let old = [Float](repeating: 0.001, count: 2400) + [0.125]
        let changed = [Float](repeating: 0.125, count: 2400) + [0.001]
        let levels = NoiseReduction.levels(changed[...], reference: NoiseReduction.powers(old[...], size: 2400))
        XCTAssertEqual(try XCTUnwrap(levels.speech), -60, accuracy: 0.01)
        XCTAssertEqual(levels.quiet, -18.06, accuracy: 0.01)
    }

    func testRejectsUncertainTimingAndMismatchedSource() throws {
        let silence = [Float](repeating: 0, count: 12000)
        XCTAssertThrowsError(try NoiseReduction.delay(silence, silence + silence))
        XCTAssertThrowsError(try NoiseReduction.mapping(nil, raw: silence, old: silence + [1]))
        XCTAssertNil(try NoiseReduction.gain(silence[...], silence[...]))
        let half = [Float](repeating: 0.1, count: 480)
        let full = [Float](repeating: 0.2, count: 480)
        XCTAssertEqual(try XCTUnwrap(NoiseReduction.gain(full[...], half[...])), 2, accuracy: 0.001)
    }

    func testReorderedSegmentsWithPartialLastMillisecond() throws {
        let plan = try JSONDecoder().decode(SegmentTimeline.self, from: Data("""
        {"schemaVersion":2,"segments":[],"timingVerified":true,"durationMs":4,
        "retained":[{"startMs":2,"endMs":4},{"startMs":0,"endMs":1}]}
        """.utf8))
        let raw = (0..<198).map(Float.init)
        let edited = Array(raw[96...]) + Array(raw[..<48])
        XCTAssertEqual(try NoiseReduction.mapping(plan, raw: raw, old: edited), [96..<198,0..<48])
        XCTAssertThrowsError(try NoiseReduction.mapping(plan, raw: raw, old: Array(edited.reversed())))
    }

    func testApprovalRequiredAndHistoricalHandoffSurvives() throws {
        try checkHandoff(reportName: "noise-report.json")
    }

    func testLegacyReportStillDelivers() throws {
        try checkHandoff(reportName: "fan-report.json")
    }

    private func checkHandoff(reportName: String) throws {
        let workspace = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: workspace, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: workspace) }
        let request = RecordingRequest(requestId: "test", title: "Noise", mode: .audio, text: "One.")
        let store = try SessionStore.prepare(request: request, workspace: workspace)
        let media = try store.makeTakeURL(id: "one", mode: .audio)
        let raw = [Float](repeating: 0.1, count: 48000)
        try NoiseReduction.write(raw[...], to: media)
        try store.completeTake(id: "one", mode: .audio, durationMs: 1000, script: request.text)
        let id = UUID()
        let folder = media.deletingLastPathComponent().appendingPathComponent("repair-" + id.uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        try NoiseReduction.write(raw[...], to: folder.appendingPathComponent("narration.edited.wav"))
        let levels = NoiseReduction.levels(raw[...])
        let region = NoiseReduction.Region(start: 0, end: 48000, wetGain: 1, dryGain: 1, usedTrackGain: false,
                                      fadeSamples: 11520, before: levels, after: levels)
        let report = NoiseReduction.Report(original: media.path, baseline: media.path, retained: [0..<48000],
                                      sampleRate: 48000, engine: "test", baselineDelaySamples: 0, joinFadeSamples: 0,
                                      delaySamples: 960, dryMix: 0.06, originalScan: [],
                                      baselineScan: [], regions: [region], status: "awaiting_audio_approval")
        try JSONEncoder().encode(report).write(to: folder.appendingPathComponent(reportName))
        XCTAssertThrowsError(try store.submit(repairID: id))
        _ = try store.submit()
        let prior = try XCTUnwrap(store.snapshot().handoff)
        _ = try store.approveRepair(takeID: "one", id: id, edited: false)
        XCTAssertEqual(try store.latestRepair(takeID: "one").id, id)
        XCTAssertNil(try store.snapshot().handoff)
        _ = try store.submit(repairID: id)
        let selected = try XCTUnwrap(store.snapshot().handoff?.selections.first)
        XCTAssertEqual(selected.repairReport, "takes/one/repair-\(id.uuidString)/\(reportName)")
        XCTAssertEqual(selected.media, "takes/one/repair-\(id.uuidString)/narration.edited.wav")
        XCTAssertEqual(selected.originalMedia, "takes/one/original.wav")
        XCTAssertEqual(try store.snapshot(handoffId: prior.handoffId).handoff?.selections.first?.media, selected.originalMedia)
    }
}
