import XCTest
@testable import RecorderCore

final class CaptionRecoveryTests: XCTestCase {
    private struct Packet: Codable {
        let text: String
        let timing: [PromptProgress.TimedText]
    }

    private func recover(_ source: [String], _ live: [String], script: String, start: Int = 0) throws -> Packet {
        func data(_ words: [String], start: Int) throws -> Data {
            let runs: [PromptProgress.TimedText] = words.enumerated().map { index, text in
                let time = start + index * 200
                return .init(text: text, span: .init(startMs: time, endMs: time + 200))
            }
            return try JSONEncoder().encode(Packet(text: words.joined(), timing: runs))
        }
        let result = try CaptionRecovery.recover(data(source, start: 200), live: data(live, start: start), script: script)
        return try JSONDecoder().decode(Packet.self, from: result)
    }

    func testOpeningRequiresBothTimedEvidenceAndMatchingContext() throws {
        let source = [" the", " harbor", " grows", " quiet"]
        let live = ["Finally", " the", " Harbour", " grows", " quiet"]
        let script = "Finally, the harbor grows quiet."
        XCTAssertEqual(try recover(source, live, script: script).text, "Finally the harbor grows quiet")
        XCTAssertEqual(try recover(source, live, script: script, start: 800).text, source.joined())
        XCTAssertEqual(try recover(source, [], script: script).text, source.joined())
        XCTAssertEqual(try recover(source, live, script: "Finally the lights fade.").text, source.joined())
        XCTAssertEqual(try recover(live, live, script: script).text, live.joined())
    }

    func testChineseRunDoesNotDuplicateSecondCharacter() throws {
        let packet = try recover(["下", "安", "静", "了"], ["台下", "安静", "了"], script: "台下安静了。")
        XCTAssertEqual(packet.text, "台下安静了")
        XCTAssertEqual(packet.timing.first?.span?.endMs, packet.timing[1].span?.startMs)
    }

    func testMissingSentenceUsesOnlyUncoveredLiveTimingAndKeepsSpelling() throws {
        func packet(_ words: [String], start: Int) throws -> Data {
            let runs: [PromptProgress.TimedText] = words.enumerated().map { index, text in
                let time = start + index * 100
                return .init(text: text, span: .init(startMs: time, endMs: time + 100))
            }
            return try JSONEncoder().encode(Packet(text: words.joined(), timing: runs)) + Data([10])
        }
        let source = try packet(["Before."], start: 0) + packet([" After."], start: 700)
        let script = "Heavy clouds cross the harbor."
        let words = [" heavy", " clouds", " cross", " the", " harbour."]
        func restore(_ words: [String], start: Int) throws -> [Packet] {
            let output = try CaptionRecovery.recover(source, live: packet(words, start: start), script: script)
            return try output.split(separator: 10).map { try JSONDecoder().decode(Packet.self, from: Data($0)) }
        }
        let restored = try restore(words, start: 100)
        XCTAssertEqual(restored.map(\.text), ["Before.", words.joined(), " After."])
        XCTAssertEqual(restored[1].timing.last?.span?.endMs, 600)
        XCTAssertEqual(try restore(words, start: 0).count, 2)
        XCTAssertEqual(try restore(words, start: 250).count, 2)
        XCTAssertEqual(try restore(Array(words.dropLast()), start: 100).count, 2)
    }
}
