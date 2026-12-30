import AppKit
import SwiftUI

struct AgentConnectionGuide: View {
    @Environment(\.dismiss) private var dismiss
    @State private var copied = false

    private var instructions: String {
        let path = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/narration-recorder").path
        let quotedPath = "'" + path.replacingOccurrences(of: "'", with: "'\\''") + "'"
        return """
        When I ask to record narration, run this command from the video project folder with the final script. Let it wait while I record and send the selected take.

        \(quotedPath) record --script '/path/to/narration.md'

        For a submitted video, review the selected version before export. With FFmpeg on PATH, use export-camera --workspace . --id RECORDING --handoff-id HANDOFF --take-id TAKE --output author.mp4 with the returned recordingId, handoffId and selectedTakeId. Use cameraExportPath and playbackTranscriptPath when present. Edited already includes cuts.

        Use the returned mediaPath and scriptPath. If the command times out, run record --id with the returned recordingId from the same folder.
        """
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Text("Connect Codex or Claude Code")
                    .font(.system(size: 26, weight: .semibold))
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                ToolbarButton(title: "Close Agent Guide", symbol: "xmark", iconOnly: true) { dismiss() }
                    .keyboardShortcut(.cancelAction)
            }
            Text("Give these instructions to an agent on this Mac, or save them in the project’s AGENTS.md or CLAUDE.md.")
                .font(.system(size: 13))
                .foregroundStyle(muted)
                .fixedSize(horizontal: false, vertical: true)
            ScrollView {
                Text(verbatim: instructions)
                    .font(.system(size: 13))
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
            }
            .background(Color.white.opacity(0.55))
            .overlay(Rectangle().strokeBorder(grid, lineWidth: 1))
            HStack {
                ToolbarButton(title: "Copy Instructions", symbol: "doc.on.doc", caption: "Copy") {
                    let pasteboard = NSPasteboard.general
                    pasteboard.clearContents()
                    copied = pasteboard.setString(instructions, forType: .string)
                }
                if copied {
                    Label("Copied", systemImage: "checkmark")
                        .foregroundStyle(muted)
                        .font(.system(size: 13))
                }
            }
        }
        .padding(24)
        .frame(width: 660, height: 370)
        .background(paper)
        .foregroundStyle(ink)
    }
}
