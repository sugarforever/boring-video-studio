import Foundation
import XCTest
@testable import RecorderCore

final class ReviewPerformanceTests: XCTestCase {
    func testInputMeterCanAnnounceStartupLevelsWithoutOverflow() {
        for raw in [Float.nan, .infinity, -.infinity, -.greatestFiniteMagnitude, -200] {
            XCTAssertEqual(Int(AudioEnergy.meterPower(raw)), -160)
        }
        XCTAssertEqual(AudioEnergy.meterPower(.greatestFiniteMagnitude), 0)
        XCTAssertEqual(AudioEnergy.meterPower(-21.75), -21.75)
    }

    func testReorderedPlaybackAndMissingMaterial() {
        let map = ReviewMap([
            .init(source: .init(startMs: 4000, endMs: 6000), playback: .init(startMs: 0, endMs: 2000)),
            .init(source: .init(startMs: 1000, endMs: 3000), playback: .init(startMs: 2000, endMs: 4000)),
            .init(source: .init(startMs: 3000, endMs: 3500), playback: .init(startMs: 4000, endMs: 4500))
        ])
        XCTAssertEqual(map.joins, [2000])
        XCTAssertEqual(map.convert(1300, toEdited: true), 2300)
        XCTAssertEqual(map.convert(2000, toEdited: false), 1000)
        XCTAssertEqual(map.convert(3750, toEdited: true), 0)
        XCTAssertEqual(map.convert(5000, toEdited: true), 1000)
        XCTAssertEqual(map.convert(4500, toEdited: false), 3500)
        XCTAssertEqual(ReviewMap([]).convert(1500, toEdited: false), 1500)
    }

    func testEnergyRejectsMissingSamplesAndUnflushedTail() throws {
        var energy = AudioEnergy()
        energy.append(start: 0, rate: 48000, frames: 48000, channels: 1) { _ in 0 }
        XCTAssertNil(energy.boundaries(durationMs: 1200))
        energy.append(start: 1.1, rate: 48000, frames: 4800, channels: 1) { _ in 0 }
        XCTAssertNil(energy.boundaries(durationMs: 1200))
        let file = try XCTUnwrap(energy.boundaries(durationMs: 1200, requireContinuous: false))
        XCTAssertEqual(file.quietWindows, [.init(startMs: 0, endMs: 1000), .init(startMs: 1100, endMs: 1200)])
    }

    func testOneHourOfSourceClockSummaries() throws {
        var energy = AudioEnergy()
        let clock = ContinuousClock()
        let start = clock.now
        for second in 0..<3600 {
            energy.append(start: Double(second), rate: 48000, frames: 48000, channels: 1) { frames in
                second % 4 == 0 ? 0 : Double(frames.count) * 0.04
            }
        }
        let stop = clock.now
        let result = try XCTUnwrap(energy.boundaries(durationMs: 3_600_000))
        print("60 min synthetic energy bins: accumulate \(start.duration(to: stop)), finalize \(stop.duration(to: clock.now))")
        XCTAssertEqual(result.quietWindows.count, 900)
        XCTAssertEqual(result.quietWindows.first, .init(startMs: 0, endMs: 1000))
        XCTAssertEqual(result.quietWindows.last, .init(startMs: 3_596_000, endMs: 3_597_000))
    }
}
