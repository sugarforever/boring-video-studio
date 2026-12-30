import Testing
import RecorderCore

@Test func videoSizePreference() {
    let hd = VideoSize(1280, 720), full = VideoSize(1920, 1080), ultra = VideoSize(3840, 2160)
    let choices = [hd, full, hd, ultra, VideoSize(999, 777)]
    #expect(VideoSize.ranked(choices) == [ultra, full, hd])
    #expect(VideoSize.ranked(choices, preference: full.label) == [full, hd])
    #expect(VideoSize.ranked([hd], preference: full.label) == [hd])
    #expect(VideoSize.ranked(choices, preference: hd.label) == [hd])
}
