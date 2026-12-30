import CoreImage
import XCTest
@testable import RecorderCore

final class CameraEffectsTests: XCTestCase {
    let area = CGRect(x: 0, y: 0, width: 64, height: 36)

    private func sample(_ image: CIImage, x: Int = 16) -> [UInt8] {
        var pixel = [UInt8](repeating: 0, count: 4)
        CameraRenderer.context.render(image, toBitmap: &pixel, rowBytes: 4,
                                      bounds: CGRect(x: x, y: 8, width: 1, height: 1),
                                      format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
        return pixel
    }

    func testNeutralBypassAndAppearance() throws {
        let gray = CIImage(color: CIColor(red: 0.45, green: 0.45, blue: 0.45)).cropped(to: area)
        var effects = CameraEffects()
        XCTAssertTrue(try CameraRenderer(effects).render(gray) === gray)
        effects.warmth = 1
        let warm = sample(try CameraRenderer(effects).render(gray))
        XCTAssertGreaterThan(warm[0], warm[2])
        effects = CameraEffects()
        effects.exposure = 1
        effects.smoothing = 0.8
        let bright = try CameraRenderer(effects).render(gray)
        XCTAssertEqual(bright.extent, area)
        XCTAssertGreaterThan(sample(bright)[1], sample(gray)[1])
    }

    func testBlurSoftensTheBackgroundWhileKeepingTheMaskedSubjectSharp() throws {
        let white = CIImage(color: .white).cropped(to: CGRect(x: 0, y: 0, width: 32, height: 36))
        let black = CIImage(color: .black).cropped(to: area)
        let source = white.composited(over: black)
        var effects = CameraEffects()
        effects.background = .blur
        let renderer = try CameraRenderer(effects)
        let blurred = renderer.composite(subject: source, source: source, mask: black)
        XCTAssertGreaterThan(sample(blurred, x: 32)[0], 10)
        let foreground = renderer.composite(subject: source, source: source, mask: CIImage(color: .white).cropped(to: area))
        XCTAssertEqual(sample(foreground, x: 32), sample(source, x: 32))
    }

    func testPhotoSavedWithTakeAndCroppedBehindSubject() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        XCTAssertNil(try CameraEffects.load(in: directory))
        var effects = CameraEffects()
        effects.background = .image
        XCTAssertThrowsError(try effects.save(in: directory, photo: nil))
        let blue = CIImage(color: .blue).cropped(to: CGRect(x: 0, y: 0, width: 12, height: 48))
        let photo = try XCTUnwrap(CameraRenderer.context.jpegRepresentation(
            of: blue, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!
        ))
        try effects.save(in: directory, photo: photo)
        let renderer = try XCTUnwrap(CameraEffects.load(in: directory))
        let red = CIImage(color: .red).cropped(to: area)
        let mask = CIImage(color: .white).cropped(to: CGRect(x: 0, y: 0, width: 16, height: 18))
            .composited(over: CIImage(color: .black).cropped(to: CGRect(x: 0, y: 0, width: 32, height: 18)))
        let frame = renderer.composite(subject: red, source: red, mask: mask)
        XCTAssertEqual(frame.extent, area)
        XCTAssertGreaterThan(sample(frame, x: 1)[0], 245)
        XCTAssertGreaterThan(sample(frame, x: 63)[2], 245)
    }
}
