import Testing
import Foundation
import RecorderCore

@Test func previewPlacement() {
    for width in [140.0, 1000, 2200] {
        for ratio in [1.0, 16.0 / 9, 3.0 / 4] {
            let area = CGSize(width: width, height: 240)
            let layout = PreviewPlacement(in: area, ratio: ratio)
            #expect(layout.travel.width + layout.size.width <= area.width + 0.001)
            #expect(layout.travel.height + layout.size.height <= area.height + 0.001)
        }
    }
    #expect(PreviewPlacement.moved(0.5, by: 4, within: 100) == 0.54)
    #expect(PreviewPlacement.moved(0.5, by: -300, within: 100) == 0)
    #expect(PreviewPlacement.moved(0.5, by: 300, within: 100) == 1)
    #expect(PreviewPlacement.moved(0.5, by: 10, within: 0) == 0.5)
}
