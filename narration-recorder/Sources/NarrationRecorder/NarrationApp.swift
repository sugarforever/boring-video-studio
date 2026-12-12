import AppKit
import SwiftUI

@main
struct NarrationApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        Window("Narration Recorder", id: "recorder") {
            RecorderWindow(delegate: delegate)
        }
        .defaultSize(width: 1100, height: 720)
        .windowStyle(.hiddenTitleBar)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Recording") { delegate.model.newDraft() }
                    .keyboardShortcut("n")
                Button("Import Script") { delegate.model.importScript() }
                    .keyboardShortcut("o")
            }
        }
    }
}

private struct RecorderWindow: View {
    let delegate: AppDelegate
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        RecorderScreen(model: delegate.model)
            .frame(minWidth: 850, minHeight: 575)
            .preferredColorScheme(.light)
            .onAppear { delegate.reopenWindow = { openWindow(id: "recorder") } }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let model = RecorderModel()
    var reopenWindow: (() -> Void)?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        model.restoreInterruptedEdits()
        NSApp.activate()
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.pathExtension == "narrationrequest" {
            model.openRequest(url)
        }
        application.activate()
        bringWindowForward(application)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { bringWindowForward(sender) }
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard model.busy else { return .terminateNow }
        let alert = NSAlert()
        alert.messageText = "Recording Still in Progress"
        alert.informativeText = "Stop recording and wait for it to save before quitting."
        alert.runModal()
        return .terminateCancel
    }

    private func bringWindowForward(_ application: NSApplication) {
        if let window = application.windows.first(where: { $0.canBecomeKey && $0.isVisible }) {
            window.makeKeyAndOrderFront(nil)
        } else {
            reopenWindow?()
        }
    }
}
