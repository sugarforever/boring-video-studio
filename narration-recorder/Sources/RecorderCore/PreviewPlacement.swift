import Foundation

public struct PreviewPlacement {
    public let size: CGSize
    public let travel: CGSize

    public init(in area: CGSize, ratio: Double) {
        let width = min(area.width, area.height * ratio, min(480, max(220, area.width * 0.38)))
        size = CGSize(width: width, height: width / ratio)
        travel = CGSize(width: max(0, area.width - width), height: max(0, area.height - size.height))
    }

    public static func moved(_ position: Double, by delta: Double, within distance: Double) -> Double {
        distance > 0 ? min(1, max(0, position + delta / distance)) : position
    }
}
