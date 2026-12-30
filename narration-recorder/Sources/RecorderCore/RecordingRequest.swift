import Foundation

public enum RecordingMode: String, Codable, Sendable {
    case audio, video

    var fileExtension: String {
        switch self {
        case .audio: "wav"
        case .video: "mov"
        }
    }

    var mediaType: String {
        switch self {
        case .audio: "audio/wav"
        case .video: "video/quicktime"
        }
    }

    var tracks: [String] {
        switch self {
        case .audio: ["audio"]
        case .video: ["audio", "video"]
        }
    }
}

public enum ScriptFormat: String, Codable, Sendable {
    case plainText, markdown, srt, vtt
}

public enum RecorderError: LocalizedError, Sendable {
    case invalidRequest(String)
    case requestConflict
    case invalidPath(String)
    case notFound(String)
    case alreadyExists(String)
    case invalidTake(String)
    case noSelection

    public var errorDescription: String? {
        switch self {
        case .invalidRequest(let message): message
        case .requestConflict: "This request ID already belongs to a different script or recording settings."
        case .invalidPath(let path): "Invalid or unsafe recording path: \(path)"
        case .notFound(let path): "Recording file or directory was not found: \(path)"
        case .alreadyExists(let path): "The recording destination already exists: \(path)"
        case .invalidTake(let message): message
        case .noSelection: "Select a completed take before submitting."
        }
    }
}

public struct RecordingRequest: Codable, Equatable, Sendable {
    public let requestId: String
    public let title: String
    public let mode: RecordingMode
    public let text: String
    public let locale: String?

    private struct Input: Codable {
        let format: ScriptFormat
        let text: String
        let locale: String?
    }

    private enum CodingKeys: String, CodingKey {
        case schemaVersion, requestId, title, mode, layout, input
    }

    public init(requestId: String, title: String, mode: RecordingMode, text: String, locale: String? = nil) {
        self.requestId = requestId.trimmingCharacters(in: .whitespacesAndNewlines)
        self.title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        self.mode = mode
        self.text = Self.cleanText(text)
        let value = locale?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.locale = value == "" ? nil : value
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let version = try container.decode(Int.self, forKey: .schemaVersion)
        guard version == 1 else {
            throw RecorderError.invalidRequest("Unsupported request schema version \(version).")
        }
        let layout = try container.decode(String.self, forKey: .layout)
        guard layout == "whole" else {
            throw RecorderError.invalidRequest("Unsupported recording layout \(layout). Use whole for this version.")
        }
        let input = try container.decode(Input.self, forKey: .input)
        self.init(
            requestId: try container.decode(String.self, forKey: .requestId),
            title: try container.decode(String.self, forKey: .title),
            mode: try container.decode(RecordingMode.self, forKey: .mode),
            text: try Self.normalizedText(input.text, format: input.format),
            locale: input.locale
        )
        try validate()
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(1, forKey: .schemaVersion)
        try container.encode(requestId, forKey: .requestId)
        try container.encode(title, forKey: .title)
        try container.encode(mode, forKey: .mode)
        try container.encode("whole", forKey: .layout)
        try container.encode(Input(format: .plainText, text: text, locale: locale), forKey: .input)
    }

    public static func readText(from url: URL) throws -> String {
        let format: ScriptFormat
        switch url.pathExtension.lowercased() {
        case "txt": format = .plainText
        case "md", "markdown": format = .markdown
        case "srt": format = .srt
        case "vtt": format = .vtt
        default: throw RecorderError.invalidRequest("Import a TXT, Markdown, SRT, or VTT script.")
        }
        return try normalizedText(String(contentsOf: url, encoding: .utf8), format: format)
    }

    public static func normalizedText(_ text: String, format: ScriptFormat) throws -> String {
        let source = cleanText(text)
        let text: String
        switch format {
        case .plainText:
            text = source
        case .markdown:
            let document = try AttributedString(
                markdown: source,
                options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
            )
            text = String(document.characters)
                .replacingOccurrences(of: #"(?m)^ {0,3}#{1,6}[ \t]+"#, with: "", options: .regularExpression)
        case .srt, .vtt:
            text = subtitleText(from: source)
        }
        let normalized = cleanText(text)
        guard !normalized.isEmpty else { throw RecorderError.invalidRequest("The script is empty.") }
        return normalized
    }

    func validate() throws {
        guard !requestId.isEmpty else { throw RecorderError.invalidRequest("A request ID is required.") }
        guard !title.isEmpty else { throw RecorderError.invalidRequest("A title is required.") }
        guard !text.isEmpty else { throw RecorderError.invalidRequest("The script is empty.") }
    }

    private static func cleanText(_ text: String) -> String {
        let withoutBOM = text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
        return withoutBOM
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func subtitleText(from text: String) -> String {
        let separated = text.replacingOccurrences(of: #"\n[ \t]*\n(?:[ \t]*\n)*"#, with: "\n\n", options: .regularExpression)
        return separated.components(separatedBy: "\n\n").compactMap { block in
            let lines = block.components(separatedBy: "\n")
            guard let first = lines.first,
                  first != "NOTE", !first.hasPrefix("NOTE "), !first.hasPrefix("NOTE\t"),
                  first != "STYLE", first != "REGION",
                  let timing = lines.prefix(2).firstIndex(where: { line in
                      line.range(of: #"^\s*(?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+(?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3}(?:\s|$)"#,
                                 options: .regularExpression) != nil
                  }) else { return nil }
            return lines.dropFirst(timing + 1).joined(separator: "\n")
                .replacingOccurrences(of: #"<[^>]*>"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: "&lt;", with: "<")
                .replacingOccurrences(of: "&gt;", with: ">")
                .replacingOccurrences(of: "&nbsp;", with: " ")
                .replacingOccurrences(of: "&amp;", with: "&")
        }.joined(separator: "\n\n")
    }
}
