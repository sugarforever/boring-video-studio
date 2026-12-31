public struct InputChoice: Equatable, Sendable {
    public private(set) var ids: [String] = []
    public var selected = ""
    public init() {}

    public mutating func refresh(_ available: [String], defaultID: String?, locked: Bool) {
        var seen = Set<String>()
        ids = available.filter { seen.insert($0).inserted }
        if !locked && !seen.contains(selected) {
            selected = defaultID.flatMap { seen.contains($0) ? $0 : nil } ?? ids.first ?? ""
        }
    }
}
