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
}
