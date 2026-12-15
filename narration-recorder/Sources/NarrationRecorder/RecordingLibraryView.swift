import AppKit
import AVKit
import RecorderCore
import SwiftUI

struct RecordingLibraryView: View {
    private struct ScanRequest: Equatable {
        let folders: [URL]
        let revision: Int
    }

    @ObservedObject var model: RecorderModel
    @Environment(\.dismiss) private var dismiss
    @State private var library: RecordingLibrary?
    @State private var selected: URL?
    @State private var revision = 0

    var body: some View {
        let request = ScanRequest(folders: model.libraryWorkspaces, revision: revision)
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("Projects")
                    .font(.system(size: 28, weight: .semibold))
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                ToolbarButton(title: "Add Project Folder", symbol: "folder.badge.plus", caption: "Add") {
                    model.addLibraryFolder()
                    revision += 1
                }
                ToolbarButton(title: "Refresh Projects", symbol: "arrow.clockwise", iconOnly: true) { revision += 1 }
                    .disabled(request.folders.isEmpty)
                ToolbarButton(title: "Close Projects", symbol: "xmark", iconOnly: true) { dismiss() }
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
            Divider().overlay(grid)
            content
            if let library, !library.unreadableWorkspaces.isEmpty || library.unreadableRecordings > 0 {
                Divider().overlay(grid)
                VStack(alignment: .leading, spacing: 4) {
                    if !library.unreadableWorkspaces.isEmpty {
                        Text("Unable to read \(library.unreadableWorkspaces.map(\.path).joined(separator: ", "))")
                            .textSelection(.enabled)
                    }
                    if library.unreadableRecordings > 0 {
                        Text("Unable to open \(library.unreadableRecordings) recording project(s).")
                    }
                }
                .font(.system(size: 12))
                .foregroundStyle(muted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 24)
                .padding(.vertical, 10)
            }
        }
        .frame(width: 812, height: 550)
        .background(paper)
        .foregroundStyle(ink)
        .tint(signal)
        .task(id: request) {
            let result = await Task.detached(priority: .userInitiated) {
                RecordingLibrary.scan(workspaces: request.folders)
            }.value
            guard !Task.isCancelled else { return }
            if !result.projects.contains(where: { $0.id == selected }) { selected = result.projects.first?.id }
            library = result
        }
    }

    @ViewBuilder private var content: some View {
        if let library, !library.projects.isEmpty {
            HStack(spacing: 0) {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(library.projects) { project in
                            projectRow(project)
                        }
                    }
                }
                .frame(width: 240)
                Rectangle().fill(grid).frame(width: 1)
                if let project = library.projects.first(where: { $0.id == selected }) {
                    RecordedProjectDetail(project: project) {
                        do {
                            try model.openPlayback(project)
                            dismiss()
                        } catch { return error.localizedDescription }
                        return nil
                    }
                        .id(project.id)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 9) {
                if library == nil {
                    ProgressView("Loading projects…")
                } else {
                    Text("No Recording Projects")
                        .font(.system(size: 20, weight: .semibold))
                    Text("Saved recordings appear here. To find earlier recordings, add the folder where you saved them.")
                        .foregroundStyle(muted)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(24)
        }
    }

    private func projectRow(_ project: RecordedProject) -> some View {
        let isSelected = selected == project.id
        return Button {
            selected = project.id
        } label: {
            HStack(spacing: 0) {
                Rectangle().fill(isSelected ? signal : .clear).frame(width: 3)
                VStack(alignment: .leading, spacing: 5) {
                    Text(project.title)
                        .font(.system(size: 14, weight: .semibold))
                        .lineLimit(2)
                    Text(recordingDate(project.recordedAt))
                        .font(.system(size: 12).monospacedDigit())
                    Text(project.workspace.lastPathComponent)
                        .font(.system(size: 11))
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .foregroundStyle(isSelected ? paper : ink)
            .background(isSelected ? ink : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .help(project.workspace.path)
        .overlay(alignment: .bottom) { Rectangle().fill(grid).frame(height: 1) }
    }
}

private struct RecordedProjectDetail: View {
    let project: RecordedProject
    let openPlayback: () -> String?
    @State private var openFailure: String?
    @State private var takeID: String
    @State private var showOriginal = false
    @State private var playOriginal = false
    @State private var player: AVPlayer?
    @State private var reviewMap = ReviewMap([])

    init(project: RecordedProject, openPlayback: @escaping () -> String?) {
        self.openPlayback = openPlayback
        self.project = project
        _takeID = State(initialValue: project.selectedTakeID ?? project.takes.last?.id ?? "")
    }

    private var take: LibraryTake? {
        project.takes.first { $0.id == takeID } ?? project.takes.last
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 12) {
                    Text(project.title)
                        .font(.system(size: 25, weight: .semibold))
                        .tracking(-0.5)
                        .accessibilityAddTraits(.isHeader)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                    ToolbarButton(title: "Open Project in Recorder", symbol: "arrow.up.forward.square", caption: "Open") {
                        stopPlayback()
                        openFailure = openPlayback()
                    }
                    ToolbarButton(title: "Show Project in Finder", symbol: "folder", iconOnly: true) {
                        NSWorkspace.shared.activateFileViewerSelecting([project.id])
                    }
                }
                if let openFailure { Text(openFailure).foregroundStyle(signal) }
                if let take {
                    media(for: take)
                    ManuscriptReadingView(
                        text: showOriginal ? project.originalScript : try? take.scriptText(),
                        showOriginal: $showOriginal
                    )
                }
            }
            .padding(24)
        }
        .onChange(of: take?.id) { stopPlayback() }
        .onChange(of: take?.mediaURL) { stopPlayback() }
        .onChange(of: take?.editedMediaURL) { stopPlayback() }
        .onChange(of: playOriginal) {
            guard let take, let player else { return }
            let url = playOriginal ? take.mediaURL : take.editedMediaURL
            guard let url else { stopPlayback(); return }
            self.player = reviewPlayer(url: url, replacing: player, map: reviewMap, edited: !playOriginal)
        }
        .onDisappear { stopPlayback() }
    }

    private func media(for take: LibraryTake) -> some View {
        let edited = !playOriginal && take.editedMediaURL != nil
        let duration = edited ? take.editedDurationMs ?? take.durationMs : take.durationMs
        let url = edited ? take.editedMediaURL : take.mediaURL
        return VStack(alignment: .leading, spacing: 10) {
            Picker("Takes", selection: $takeID) {
                ForEach(project.takes) { version in
                    Text("Take \(version.number)").tag(version.id)
                }
            }
            .fixedSize()
            if take.editedMediaURL != nil {
                Picker("Playback version", selection: $playOriginal) {
                    Text("Original").tag(true)
                    Text("Edited").tag(false)
                }
                .labelsHidden()
                .pickerStyle(.segmented)
                .fixedSize()
            }
            HStack(spacing: 8) {
                Text(take.mode == .video ? "MOV · Video and audio" : "WAV · Audio")
                Text("·").accessibilityHidden(true)
                Text(displayDuration(duration)).monospacedDigit()
                Text("·").accessibilityHidden(true)
                Text(recordingDate(take.recordedAt)).monospacedDigit()
            }
            .font(.system(size: 12))
            .foregroundStyle(muted)
            if let url {
                if let player {
                    if take.mode == .video {
                        RecordedVideoView(player: player)
                            .frame(height: 245)
                    } else {
                        AudioReview(player: player, durationMs: duration)
                            .id(player)
                            .frame(height: 139)
                    }
                    JoinReview(player: player, map: reviewMap, edited: edited)
                        .id(take.id)
                }
                HStack(spacing: 8) {
                    if player == nil {
                        ToolbarButton(title: "Play", symbol: "play.fill") {
                            reviewMap = ReviewMap(timelineURL: take.timelineURL)
                            player = reviewPlayer(url: url, replacing: nil, map: reviewMap, edited: edited)
                        }
                    }
                    ToolbarButton(title: "Show Media File in Finder", symbol: "doc", iconOnly: true) {
                        NSWorkspace.shared.activateFileViewerSelecting([url])
                    }
                }
            } else {
                Label("The media file has moved or can’t be read.", systemImage: "exclamationmark.circle")
                    .font(.system(size: 13))
                    .foregroundStyle(muted)
            }
        }
    }

    private func stopPlayback() {
        player?.pause()
        player = nil
    }
}

private struct ManuscriptReadingView: View {
    let text: String?
    @Binding var showOriginal: Bool

    private static let parchment = Color(red: 245 / 255, green: 244 / 255, blue: 237 / 255)
    private static let manuscriptFont = NSFont(name: "STSongti-SC-Regular", size: 21)
        .map { Font($0) } ?? .system(size: 21, design: .serif)

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Script")
                    .font(.system(size: 15, weight: .semibold))
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Picker("Script Version", selection: $showOriginal) {
                    Text("Recorded").tag(false)
                    Text("Original").tag(true)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .fixedSize()
            }
            Rectangle().fill(grid).frame(height: 1)
            if let text {
                Text(verbatim: text)
                    .font(Self.manuscriptFont)
                    .tracking(0.3)
                    .lineSpacing(9)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            } else {
                Text("The script for this take can’t be read.")
                    .font(.system(size: 13))
                    .foregroundStyle(muted)
            }
        }
        .padding(22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Self.parchment)
        .overlay(alignment: .top) { Rectangle().fill(grid).frame(height: 1) }
    }
}

private func recordingDate(_ date: Date?) -> String {
    date?.formatted(.dateTime.year().month().day().hour().minute()) ?? "Date unknown"
}
