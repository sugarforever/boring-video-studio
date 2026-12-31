public struct VideoSize: Hashable, Sendable {
    public let width: Int
    public let height: Int
    public init(_ width: Int, _ height: Int) { self.width = width; self.height = height }
    public var label: String { "\(width)×\(height)" }

    public static func ranked(_ sizes: [Self], preference: String = "") -> [Self] {
        let sorted = Set(sizes).filter { $0.width > 0 && $0.height > 0 && $0.width.isMultiple(of: 2) && $0.height.isMultiple(of: 2) }
            .sorted { ($0.width * $0.height, $0.width) > ($1.width * $1.height, $1.width) }
        guard let index = sorted.firstIndex(where: { $0.label == preference }) else { return sorted }
        return Array(sorted[index...])
    }
}
