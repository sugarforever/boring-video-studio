import Testing
import RecorderCore

@Test func hotPlugSelection() {
    var input = InputChoice()
    input.refresh(["usb", "built-in"], defaultID: "built-in", locked: false)
    #expect(input.selected == "built-in")
    input.refresh(["phone", "desk", "phone", "built-in"], defaultID: "phone", locked: false)
    #expect(input.ids == ["phone", "desk", "built-in"])
    #expect(input.selected == "built-in")
    input.selected = "phone"
    input.refresh(["desk"], defaultID: nil, locked: true)
    #expect(input.selected == "phone")
    input.refresh(["desk"], defaultID: nil, locked: false)
    #expect(input.selected == "desk")
    input.refresh(["desk", "phone"], defaultID: "phone", locked: false)
    #expect(input.selected == "desk")
    input.refresh([], defaultID: nil, locked: false)
    #expect(input.selected.isEmpty)
}
