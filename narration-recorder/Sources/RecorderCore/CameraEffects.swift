import CoreImage
import Foundation
import ImageIO
import Vision

/// Snapshotted before capture so a retry never depends on the current camera UI
/// or on the user keeping a selected photo at its original path.
public struct CameraEffects: Codable, Equatable, Sendable {
    public enum Background: String, Codable, Sendable { case off, blur, image }

    public var smoothing = 0.0
    public var exposure = 0.0
    public var warmth = 0.0
    public var background = Background.off

    public init() {}

    public var enabled: Bool { self != CameraEffects() }

    public func save(in folder: URL, photo: Data?) throws {
        guard enabled else { return }
        if background == .image {
            guard let photo, CIImage(data: photo) != nil else { throw Self.missingPhoto }
            try photo.write(to: folder.appendingPathComponent("background.jpg"), options: .atomic)
        }
        try JSONEncoder().encode(self).write(to: folder.appendingPathComponent("camera.json"), options: .atomic)
    }

    public static func load(in folder: URL) throws -> CameraRenderer? {
        let recipe = folder.appendingPathComponent("camera.json")
        guard FileManager.default.fileExists(atPath: recipe.path) else { return nil }
        let effects = try JSONDecoder().decode(Self.self, from: Data(contentsOf: recipe))
        let photo = effects.background == .image ? try Data(contentsOf: folder.appendingPathComponent("background.jpg")) : nil
        return try CameraRenderer(effects, photo: photo)
    }

    static let missingPhoto = RecorderError.invalidTake("Choose a readable background image.")

    public static func resizedPhoto(at url: URL) throws -> Data {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 2560
              ] as CFDictionary),
              let data = CameraRenderer.context.jpegRepresentation(
                of: CIImage(cgImage: image), colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!
              ) else { throw missingPhoto }
        return data
    }
}

/// Each invocation creates its own Vision request and immutable CI graph.
/// Only the thread-safe CIContext and the selected background are shared.
public final class CameraRenderer: Sendable {
    public static let context = CIContext(options: [.cacheIntermediates: false])
    private let settings: CameraEffects
    private let photo: CIImage?

    public init(_ settings: CameraEffects, photo: Data? = nil) throws {
        self.settings = settings
        self.photo = photo.flatMap { CIImage(data: $0) }
        if settings.background == .image, self.photo == nil { throw CameraEffects.missingPhoto }
    }

    public func render(_ input: CIImage) throws -> CIImage {
        guard settings.enabled else { return input }
        let bounds = input.extent
        var subject = input
        if settings.smoothing > 0 {
            subject = subject.clampedToExtent().applyingFilter("CINoiseReduction", parameters: [
                "inputNoiseLevel": 0.055 * settings.smoothing, "inputSharpness": 0.15
            ]).cropped(to: bounds)
        }
        if settings.exposure > 0 {
            subject = subject.applyingFilter("CIExposureAdjust", parameters: ["inputEV": 0.55 * settings.exposure])
        }
        if settings.warmth > 0 {
            subject = subject.applyingFilter("CITemperatureAndTint", parameters: [
                "inputNeutral": CIVector(x: 6500, y: 0),
                "inputTargetNeutral": CIVector(x: 6500 - 1200 * settings.warmth, y: 0)
            ])
        }
        guard settings.background != .off else { return subject }
        let request = VNGeneratePersonSegmentationRequest()
        request.qualityLevel = .balanced
        request.outputPixelFormat = kCVPixelFormatType_OneComponent8
        try VNImageRequestHandler(ciImage: input, options: [:]).perform([request])
        guard let buffer = request.results?.first?.pixelBuffer else {
            throw RecorderError.invalidTake("Person segmentation is unavailable on this device.")
        }
        return composite(subject: subject, source: input, mask: CIImage(cvPixelBuffer: buffer))
    }

    func composite(subject: CIImage, source: CIImage, mask: CIImage) -> CIImage {
        let bounds = source.extent
        let matte = mask.transformed(by: CGAffineTransform(
            scaleX: bounds.width / mask.extent.width, y: bounds.height / mask.extent.height
        )).transformed(by: .init(translationX: bounds.minX, y: bounds.minY))
        let background: CIImage
        if settings.background == .image, let photo {
            let scale = max(bounds.width / photo.extent.width, bounds.height / photo.extent.height)
            let scaled = photo.transformed(by: .init(scaleX: scale, y: scale))
            background = scaled.transformed(by: .init(
                translationX: bounds.midX - scaled.extent.midX, y: bounds.midY - scaled.extent.midY
            )).cropped(to: bounds)
        } else {
            background = source.clampedToExtent().applyingGaussianBlur(sigma: bounds.height * 0.017).cropped(to: bounds)
        }
        return subject.applyingFilter("CIBlendWithMask", parameters: [
            kCIInputBackgroundImageKey: background, kCIInputMaskImageKey: matte
        ]).cropped(to: bounds)
    }
}
