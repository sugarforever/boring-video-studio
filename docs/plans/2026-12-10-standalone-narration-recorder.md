# 独立 macOS 口播录制应用技术设计

*2026-12-10 · 设计提案与开发交接稿*

我建议把 `Boring Video Studio` 的口播录制能力做成一个独立的 Mac 应用。Codex、Claude Code 或 Studio 的 Agent 可以交来口播稿或参考字幕，拉起提词和录制窗口。用户在窗口里预览、录制、选片并提交。发起方按录制会话 ID 取回选中素材，继续原来的剪辑或字幕任务。

Artifact Shelf 提供了一个可用的先例。Agent 通过稳定命令提交一条记录，应用负责校验并维护状态，大文件按路径引用。口播场景多了半条链路，录制应用先接收任务，再在用户选片后发布结果。独立应用的主要界面是提词、摄像头预览、录制和试听。 [Artifact Shelf 规划](thread://01a25a6f-9633-7e51-bc5f-f80c50c9f1e0?hostId=local)

## 借用现有代码的边界

| 现有实现 | 独立应用可以借用的部分 |
| --- | --- |
| Python 网页录制器已经支持整篇和分段录制，并通过 `handoff.json` 交回选中的 Take 和文件路径。整篇摄像头模式下，`audio` 与 `video` 可以指向同一个容器 | 沿用按录制会话、稿件快照和选中 Take 交接的习惯。通过适配器输出现有 skill 能认识的字段。 [网页录制器](../../skills/boring-video/record-narration/scripts/recorder.py) · [摄像头交接说明](../../skills/boring-video/record-narration/references/camera.md) |
| Studio 已有基于 Electron、SvelteKit 和独立 Node 后端的纯音频录制。编译后的 Swift helper 用 AVAudioEngine 采集，现有音频契约是 48 kHz 单声道 PCM WAV | 复用采集生命周期、设备能力、WAV 和拼接测试。摄像头和同步写入另有实现工作。 [Swift 采集 ADR](../adr/0001-swift-sole-audio-capture-owner.md) · [Swift helper](../../app/desktop/narration/narration-helper.swift) · [采集契约](../../app/src/lib/server/narration/capture.ts) |
| 摄像头分支 `codex/narration-camera-effects` 已有大窗口、恢复原画面、美颜和背景效果，参照提交 `1f56d74f` | 把网页作为体验和逐项验收参考。原生采集、预览合成及导出时的颜色和构图都要重新核验。 |
| Studio 已通过 `transcribe_audio` 统一本地 faster-whisper 和 Provider 转写结果，下游依赖带时间的 `words` 及 `segments` | 原生 Speech 应接入现有转写适配接口。原始时序、资产状态和转写错误由适配器处理。 [Speech ADR](../adr/0006-speech-runs-through-app-tools.md) · [转写接口](../../app/src/lib/server/speech/transcription.ts) |

仓库已有的 ADR 针对 Studio 内的纯音频版本。下文的独立客户端沿用 Swift 作为唯一采集方的原则。Studio 现有 UI 和 Pi 运行时通过调用边界接入。

## 已确认的首版范围

- **平台**。首版面向 Apple 芯片 Mac、macOS 26+ 和同一 macOS 用户下的本机 Agent。用 SwiftUI/AppKit 做独立窗口，Swift 负责媒体采集、预览和落盘。分发前验证 Developer ID 签名、公证以及相机和麦克风权限。 [Apple 公证文档](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/) · [相机权限用途说明](https://developer.apple.com/documentation/bundleresources/information-property-list/nscamerausagedescription)
- **录制范围**。先验收原生录音录像、大窗口预览、暂停与继续、试听和选片交接，再逐项迁移网页美颜与背景。用户希望能顺着稿连续念，靠跟读、差异显示和重录识别减少手动逐卡录制。逐卡重录的首版优先级让位于连续录制原型的验证，保留手动分段或重录用来处理例外。
- **独立使用**。首版支持从 Finder 打开应用、手动粘贴或导入稿件并录制。手动使用时由用户选保存文件夹。发起方是 Agent 时，素材存入约定的项目目录。两条路径共用录制、试听和选片逻辑。
- **单会话采集**。首版在采集期间暂不接收另一份稿件。不同的请求返回忙碌状态和可重试提示，由发起方保存原请求，当前稿和录制保持不动。重发同一请求 ID 仍可读取原会话状态。待录列表和自动切换后续评估。
- **通知范围**。建议同一个 Agent 任务还在等待时直接取回结果并继续。Agent 已退出或已结束本轮时，通过同一录制会话重新取回。主动唤醒原聊天留作各宿主的单独验证。
- **平台选择的代价**。SwiftUI 能直接使用系统媒体和 Speech 框架，适合当前 Mac 优先的假设。使用 Electron 可以多复用 Studio 已有界面，但仍要给 macOS 原生媒体实现留出桥接层。如果 Windows 成为首版要求，重新比较界面框架和采集后端。CLI 和文件契约可沿用。

术语沿用仓库现有的 Script、Card、Take、Selection 和 RecordingSession。整篇模式可映射成只有一张 Card。**参考字幕**是录制前导入的 SRT/VTT，它的文字可以提词，时间码属于原始参考素材。**录制后转写**绑定具体 Take 的媒体时间轴。**交接清单**固定一批 Selection 及其素材路径。录制会话 ID、交接 ID 和 Agent 聊天 ID 各自独立。 [现有术语表](../../GLOSSARY.md)

## 本机调用与素材回传

```mermaid
sequenceDiagram
    participant A as Codex / Claude Code
    participant C as 本机 CLI
    participant R as 独立录制应用
    participant U as 用户
    participant F as 项目录制目录
    A->>C: open 请求
    C->>F: 原子写入请求文件
    C->>R: 通过系统打开请求文档
    C-->>A: 返回录制会话 ID 与查询位置
    U->>R: 预览、录制、选片并提交
    R->>F: 保存媒体和稿件快照
    R->>F: 发布交接清单
    A->>C: status 或 wait
    C-->>A: 返回完成状态、交接 ID 及清单路径
    A->>F: 读取选中素材
```

CLI 是给本机 Agent 的稳定入口。建议用 `NSWorkspace` 把一个专用类型的请求文档交给 AppKit 的打开文档处理流程。这样可以用同一种请求验证应用尚未启动和已经打开的两条路径。重复打开定位到同一个录制会话。启动成功后仍以应用确认受理和录制状态为准。SwiftUI 手动导入稿件也调用同一套会话逻辑。首版用项目目录中的状态文件即可，后续可在 CLI 外面加一层本地 stdio MCP。 [NSWorkspace](https://developer.apple.com/documentation/appkit/nsworkspace) · [Codex 本地 MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli#stdio-servers) · [Claude Code 本地 MCP](https://code.claude.com/docs/en/mcp#option-3-add-a-local-stdio-server)

以下命令及字段是拟议接口，供后续开发使用。

```sh
narration-recorder open --request request.json --workspace /path/to/project --json
narration-recorder status --workspace /path/to/project --id <recording-id> --json
narration-recorder wait --workspace /path/to/project --id <recording-id> --timeout 30 --json
```

```json
{
  "schemaVersion": 1,
  "requestId": "c01ba50a-200d-4c5a-8bb6-0d1b51f6e534",
  "title": "产品介绍口播",
  "mode": "video",
  "layout": "whole",
  "input": {
    "format": "plainText",
    "text": "今天我们介绍这个功能。",
    "locale": "zh-CN"
  }
}
```

`input.format` 可为 `plainText`、`markdown`、`srt` 或 `vtt`。请求正文默认内嵌文字，CLI 如支持传入文件，由它从当前工作区读取并转成同一请求。整篇和逐卡对应 `whole` 和 `cards`。CLI 先持久化请求并在该工作区内登记稳定的录制会话 ID，再尝试打开文档。同一个 `requestId` 与相同规范化内容重放时返回原会话，内容变化时报冲突。源稿在接收时保存一份，每次开始录制再固定该 Take 对应的实际稿件版本。

App 在用户认可的项目内新建会话目录，例如 `narration/recordings/<recording-id>/`。目录在开始录制前显示给用户。CLI 输出适合机器读取的 JSON，诊断写入 stderr。应用未受理、采集忙碌、等待超时、用户取消、写入失败和完成提交均有明确状态。等待超时只结束当前查询，用户仍可继续录制。首版只开放准备、查询、等待和取回，预览设备授权和采集控制通过录制窗口触发。

### 状态与重试

| 状态 | 查询时的含义 |
| --- | --- |
| `opening` / `ready_to_record` | 请求已保存，等待应用受理 / 应用已载入稿件 |
| `busy` | 正在采集另一份稿，本次请求不进入待录列表。允许发起方在采集结束后使用同一请求 ID 重试。 |
| `recording` / `paused` / `review` | 正在录制 / 暂停 / 已封装媒体，等待用户试听或提交 |
| `submitted` | 有效交接清单已发布，响应包含 `handoffId`、`manifestPath` 和 `sessionRoot` |
| `cancelled` / `failed` | 用户明确取消 / 当前操作失败。返回错误代码和可供用户处理的说明，保留已经完成的 Take |

`open` 返回 `recordingId` 和当前状态。重复打开处于 `opening` 的会话可以重发打开请求，既有的录制窗口和媒体由原会话接管。关闭窗口和终止等待不视为取消。已提交的会话读取明确的 `handoffId` 时始终指向同一批文件。读取“最新交接”时先解析 ID，再固定到该次任务的后续步骤。

`wait` 超时返回当前状态和 `timedOut: true`，上层可再次等待或把会话 ID 留给下轮。进程退出码报告调用是否成功，录制成功与否读 JSON。JSON 以 `schemaVersion` 版本化。初版约定正整数版本，遇到未知主协议版本返回可诊断的错误，忽略已支持版本中未识别的可选字段。请求、状态和交接清单由各自的写入方创建，其他调用方通过命令读取。

### 交接清单

媒体先写入同一文件系统的临时路径，完成容器封装并确认轨道可读后，再发布到最终文件名。用户可以在此后试听和选片。点“交给 Agent”时，应用才原子发布一份带独立交接 ID 的清单。**就绪的依据是已发布清单和其中可读的素材**。如果进程在发布清单后、更新状态前退出，重启时从已完成的清单修复查询状态。后续重录可发布新交接 ID，旧清单继续固定原来的 Selection。

```json
{
  "schemaVersion": 1,
  "recordingId": "rec_01",
  "handoffId": "delivery_01",
  "sourceRevision": 1,
  "layout": "whole",
  "submittedAt": "2026-12-10T12:00:00Z",
  "selections": [
    {
      "cardId": "whole",
      "takeId": "take_01",
      "script": "takes/take_01/script.txt",
      "media": "takes/take_01/original.mov",
      "mediaType": "video/quicktime",
      "tracks": ["audio", "video"],
      "durationMs": 6230
    }
  ]
}
```

清单内的相对路径以录制会话目录为基准，CLI 额外返回绝对的会话目录和清单位置。视频模式以带音视频轨的一份原始文件为主。音频模式交付 WAV。需要单独供 ASR 使用时，从同一条媒体时间轴提取 PCM 音频，时间轴映射随处理结果保存。逐卡交接按卡片顺序列出 Selection，后续可选生成拼接音频或视频。现有 `record-narration` 的兼容适配先读新清单，再按整篇或分段模式生成原有字段。

应用只在已确认的目录下创建自己的会话文件。拒绝路径越界、符号链接越界和目标重名覆盖。项目路径和同一个请求的重复受理都需要验收。一个系统用户拥有相应目录权限时，同样可以修改文件，CLI 主要减少 Agent 手改状态和清单造成的误操作。另需用真实 Codex 和 Claude Code 的项目沙盒验收读写范围。云端聊天、远程执行器和另一台 Mac 需要另行同步媒体。 [Apple 文件访问保护](https://support.apple.com/en-mide/guide/security-pdf/secddd1d86a6/1/web/1)

### 原聊天怎么继续

- **两家共用的路径**。同一个任务仍在运行时，Agent 用有限时长的 `wait` 或 `status` 查询。聊天已结束时，用户回到原聊天说“录好了”，或从应用复制只含录制会话 ID 和工作区的回执。Agent 再读取同一交接记录。文件发布和消息通知各有自己的状态。
- **Codex 可选主动通知**。本机 `codex-cli 0.161.0` 的帮助中已确认有 `codex queue`。公开文档允许向明确的会话 UUID 排队发送文本，`--resume` 依赖可用的 daemon 或 app-server，恢复失败时命令仍可能返回成功。验证时用专门的测试聊天，区分已排队、已唤醒、Agent 已读取三种状态。使用用户确认的会话 ID，避免向最近聊天猜测投递。 [Codex queue](https://learn.chatgpt.com/docs/developer-commands?surface=cli#codex-queue)
- **Claude Code 可选主动通知**。Channels 可以给已打开并明确启用的会话推送，但仍属研究预览，有可用性限制。也可在明确需要独立续跑时使用显式会话 ID。Claude 的文档提示同时恢复并写入同一个 transcript 可能丢消息，因此旧会话还开着时采用同一会话内的读取路径。 [Claude Channels](https://code.claude.com/docs/en/channels#research-preview) · [Claude 会话管理](https://code.claude.com/docs/en/sessions)

MCP 的首个扩展只需提供相当于 `open`、`status`、`getHandoff` 的工具，共用 CLI 和应用的状态。CLI 支持 `wait` 即可覆盖基础流程。Studio 已有内部本地工具系统，可以用同一契约接入。若后续做 Codex 反向集成，使用官方 SDK 或 app-server，当前的 Codex 已移除旧 `codex mcp-server`。 [Codex 平台接口](https://developers.openai.com/blog/codex-as-a-platform) · [旧 MCP server 迁移说明](https://learn.chatgpt.com/docs/mcp-server)

## 原生采集与摄像头效果

纯音频模式从现有 Swift helper 中抽取可测试的采集和落盘逻辑。视频模式优先验证一个 `AVCaptureSession` 同时管理麦克风和摄像头。基础视频可以先用 `AVCaptureMovieFileOutput` 验证同步采集和 macOS 暂停。需要把背景和美颜录进文件时，从同一个视频帧管线预览与编码，用 `AVAssetWriter` 写入处理后的视频帧和同步音频。视频模式下由这一个采集方拥有麦克风，用于转写的音频可从同一份音视频文件导出。 [AVCaptureFileOutput](https://developer.apple.com/documentation/avfoundation/avcapturefileoutput) · [AVAssetWriter](https://developer.apple.com/documentation/avfoundation/avassetwriter)

窗口先显示原画面。大窗和输出用同一构图方向，小窗可按提词习惯镜像。开启效果后的合成帧同时供预览和写入。Vision 可以提供人物分割和面部点位，Core Image 或 Metal 负责合成、色调和局部变形。Apple 的人物分割 API 可替代网页端分割模型的职能。Vision 面部点位的密度和拓扑与网页模型不同，口红、腮红、淡黑眼圈、瘦脸和大眼需要按实际点位重新验证，局部美颜需要预留其他推理后端。 [Apple 人物分割合成示例](https://developer.apple.com/documentation/vision/applying-matte-effects-to-people-in-images-and-video) · [Vision 面部点位](https://developer.apple.com/documentation/vision/vndetectfacelandmarksrequest)

视频原型要在同一时间轴上验证暂停前后、外接麦克风、长录和摄像头断开。使用媒体时间戳定位暂停区间，回放检查恢复后的第一段，验收音轨与画面切点。以 MOV 封装原片便于原生原型，若下游要求 MP4，另用导出适配验证编码和兼容性。可以利用每个已完成的 Take 或录制段减少崩溃损失。进程被杀时，把尚未封装的文件保留为待检查记录，只有可解码的素材才允许进入 Selection。正在录的最后一段可恢复到什么程度，需要通过崩溃测试量化。

## Apple Intelligence 与原生字幕

2026-12-10 在当前 Mac 上做了只读运行时探测，环境为 Apple M3、macOS 26.6.2，Xcode SDK 26.2。`SystemLanguageModel.default.availability` 返回 `available`，`supportsLocale` 对 `zh-Hans` 返回 `true`。这验证了本机 Foundation Models 的可用性和简体中文支持标志。

`SpeechTranscriber.isAvailable` 返回 `true`，支持语言列表中有 `zh_CN`、`zh_HK`、`zh_TW`、`yue_CN`。英语出现在 `installedLocales`，但用 `en_US`、`zh_CN`、`yue_CN` 构造此次普通与带时间范围的模块时，`AssetInventory.status` 都返回 `supported`。探针按模块状态停止，未安装语音资产，也未完成一次实际转写。由此可确认 API 和语言支持，具体资产能否立即运行以模块状态为准。首次获取系统管理的资产可能需要联网。 [SpeechTranscriber](https://developer.apple.com/documentation/speech/speechtranscriber) · [AssetInventory](https://developer.apple.com/documentation/speech/assetinventory)

| 需求 | 系统能力与采用建议 |
| --- | --- |
| 口播识别、初版字幕 | 首选评估 SpeechAnalyzer + SpeechTranscriber，直接分析已录文件，保存最终结果的原始时间范围。实录对照通过后，兼容设备上的首选端侧转写可用系统模型，减少独立应用对 Python 和 Whisper 的依赖。 [SpeechAnalyzer](https://developer.apple.com/documentation/speech/speechanalyzer) |
| 跟读高亮、自动翻稿 | 后续可将同一采集服务的音频送到本地转写，并用文本匹配定位当前 Card。临时转写只参与界面提示，最终字幕用已落盘片段重新生成或验证。手动翻稿在权限或资产不可用时继续工作。 |
| 标点、分句、口误和重录建议 | 用 Foundation Models 作可选文字助手，将输入和输出绑定到原始转写版本。让用户预览并接受修改。字幕时间定位来自原始音频证据或对齐，语言模型提供文字建议。 [Foundation Models](https://developer.apple.com/documentation/foundationmodels/) · [模型可用状态](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel) |
| 消噪、音量标准化、对齐与审阅 | 使用 AVFoundation/Core Audio 验证必要的常规媒体操作。已有的音频审阅、重录编辑和对齐流程仍可由 Studio 或外部 Agent 运行。逐项用现有样本验证质量，再决定哪些依赖可以去掉。 [现有处理规范](../../skills/boring-video/record-narration/references/processing.md) |

Speech 接入要保留系统返回的文本和时间范围，适配时区分句级、词级或共享时段。只有满足下游词级时间要求的结果才写入现有 `transcript.raw.json` 契约并进入自动重切和剪辑。粒度不足时可以先生成句级 SRT，并明确提供可选对齐或已有转写后端。稿件选择与转写语言分开配置，特别检查普通话夹英语、粤语、专名和重复重读。系统资产缺失、不可用或转写失败都不能阻塞录制、选片与原片交接。首轮应跑同一批人工标注样本，对比字符错误率、切点误差、时间覆盖、转写耗时和内存，再判断是否可以从默认安装中移除 faster-whisper。

## 连续跟读和重录剪辑

用户可以按提词稿顺着念。应用跟着语音推进高亮，稳定后在稿件边上显示实际口播的增改。说错后从同一句或同一段重新读时，应用识别前一遍可能被放弃的区间。流程目标是尽量在录制中得到编辑预览，停录后优先拿到已经整理的可播放版本。

Apple 的 SpeechAnalyzer 可以持续接收音频并输出带媒体时段的识别结果。即时结果还会修订，最终结果适合做更稳定的差异和剪辑判断。现有本机探针确认接口和普通话、粤语支持，真实口播的延迟、中文时间粒度和重录识别准确率仍需测量。跟读和剪辑不能直接从 Foundation Models 获得，应用需要写对齐、识别重录候选和生成时间轴的逻辑。文字模型可用于录后解释有歧义的候选。 [Apple 实时语音识别示例](https://developer.apple.com/documentation/speech/recognizing-speech-in-live-audio) · [带时间范围的实时结果](https://developer.apple.com/videos/play/wwdc2025/277/)

| 用户看到的功能 | 建议的实现时点 | 对应的行为 |
| --- | --- | --- |
| 跟读高亮 | 录制中 | 把同一采集服务的音频流分一路做本地转写。在当前句附近匹配实际口播，先做稳定的句级高亮。有足够细的时序再显示词级进度。语音不确定或临场发挥时保留稿件位置，找到可靠的后续句再跟上。 |
| 增补、替换和跳读差异 | 录制中显示，停录后校验 | 当前行只用即时结果提示。稳定的口播才把新增标在稿件旁，对替换标出原文删除线和实际说法。跳过的内容等读到后面的锚点或停录后再判定。原稿一直作为提示和比较底稿，实际口播可以偏离它。 |
| 重录识别和自动剪辑 | 录制中标记候选，完整替代一遍后可更新预览，后台确认导出 | 只有旧的一遍明显中止、新的一遍覆盖同一位置且完整说完时，才把前一遍作为可删候选。纯文本相似只能定位候选。用前后音频和切点证据确认，刻意强调、不同位置的相同句子、临场扩写和独有内容都留在成品里。 |

举例，稿件是“这次更新有三个变化”，实际说了“这次更新有三个……这次更新有两个变化，我先讲录制”。系统先把第一遍标为候选，第二遍说完后确认它从同一位置重新开始。预览保留“这次更新有两个变化，我先讲录制”，差异标出“三个”改为“两个”和新增的一句。只有“真的真的很重要”一类重复，或两遍都包含各自独有信息时，保留内容供用户判断。

### 原始时间轴与导出

**已确认的默认行为。** 一旦完整替代已成立，且有足够证据确认旧尝试被放弃、剪切不会丢掉独有内容，应用可以自动把该区间排除在整理版之外。用户无需逐处确认，可以在试听时撤销任何一处。原片保持完整。证据不足、切点仍有歧义或口播内容可能是有意重复时，整理版默认保留该处并标出试听位置。录制中能确认的剪辑可先进入预览，其余在段末或停录后继续处理。

录制服务始终写完整的原始音视频。录制期间的高亮、差异和重录标记是独立的派生状态。听词回改时只更新对应时段的界面和候选，采集继续。剪辑计划记录原片 ID、要剪掉和要保留的时段、采用的替代片段、证据和撤销状态。实时显示“检测到重录”时，仍保留播放前一遍的入口。用户手动标记“从这里重念”也可以作为候选证据。

录制停止或一段录完后，后台校准切点，再用同一组保留时段重建音轨和视频轨。以保留后实际口播为准生成最终文稿与 SRT/VTT，时间码换算到成片时间轴，必要时用导出音频重新转写或对齐。切点不清楚时保留原话，交付明确标识需试听确认的区间。“交给 Agent”可以附上原片、可播放的整理版本、最终文稿、字幕和剪辑计划。整理版未生成时可显式交接原片，清单保留两种状态供 Agent 识别。首轮把卡拉 OK 高亮放在录制界面，成片内的字幕样式可独立导出。

现有网页接手后的处理已经区分废弃重录、有效临场发挥和意思冲突，并用同一组源时段剪音频、视频。可复用它的证据规则和评测样本。Apple 的 AVMutableComposition 支持按时间范围组合轨道，适合原生生成新版本。 [现有重录审阅规范](../../skills/boring-video/record-narration/references/retakes.md) · [Agent 剪辑流程](../../skills/boring-video/record-narration/references/agent-edit.md) · [AVMutableCompositionTrack](https://developer.apple.com/documentation/avfoundation/avmutablecompositiontrack/inserttimeranges%28_%3Aof%3Aat%3A%29)

**原生剪辑探针。** 在本机用 Swift 和 AVMutableComposition 将一个 3 秒合成 MP4 中间的 1 秒同时从音轨和视频轨移除，导出后 ffprobe 报告两条轨道各 2.000 秒。这个结果验证了已知时段可用系统 API 合成新文件。真实切点是否自然、音画同步以及实时识别能否给出正确区间，仍需按中文口播样本验收。

### 实施顺序与验收

- 先跑通实时句级高亮和稳定差异。用同一批中文真实口播测显示延迟、误跳和稿件缺失时的恢复。识别资产不可用时可手动翻稿和正常录制。
- 然后用同一批原片离线生成剪辑候选和成片。样本覆盖开头说错后重来、中段回读、连错两遍、只改一词、主动扩写、刻意重复、两处相同文句，以及中英文混说。分别记录重录漏报、误报、丢失有效内容、切点误差、字幕误差及音画同步。先控制误删，再提高召回率。
- 只有离线结果稳定后，才把确认过的候选提前到录制中更新预览。实时判断如果拖慢采集，继续实时高亮，把切点确认与导出放到每段结束或按下停止之后。录制中的更新速度和自动应用的证据门槛，用试听样本定标。验收时应看到完整替代自动进入整理版、自然重复与有效扩写保留、撤销后相应音视频与字幕同时恢复。

### 中文重录验收样本

先用仓库已有的历史案例验收音频切点、剪辑计划和撤销，再新增一组带摄像头的中文连续口播验收实时跟读和自动判断。历史案例在开发中已经看过标注，适合回归，准确率另用没有参与规则调整的新录素材测量。原始媒体留在本地项目目录。 [历史中文样本记录](./narration-holdout-20261127.md) · [Swarm 的已知重录记录](./agent-retake-v2-validation.md)

本次用当前的 `edit_audio.py` 从同一份经 SHA-256 校验的源 WAV 重放已有剪辑计划。Home Repo 的 1 刀、T3 Code / ACP 的 4 刀、Antigravity Swarm 的 6 刀，共 11 刀。三份输出的 48 kHz PCM 样本数和内容哈希均与各自的历史整理版相同。源 WAV 的哈希保持一致。单独撤销 T3 的第 2 刀后，重新生成的整理版恢复了 117,120 个样本，即 2.440 秒。另运行了重录剪辑、音频证据、音视频导出及音频编辑的 34 项现有测试，均通过。这三条真实素材的原始 WebM 都只有音轨，音画同步仍需带摄像头的新样本验收。

| 可直接复用的回归情形 | 观察到的事实 | 验收用途 |
| --- | --- | --- |
| Home Repo 里的整段替代 | 旧讲法被放弃，保留的后一次口播在源时序 127.010 至 131.930 秒 | 后一次尚未说完时只能显示候选，完整替代成立后才能自动应用。 |
| T3 的两次相同测试结果短语 | 前一次紧接前文并被保留，后一次才是历史切除区间。完整 ASR 漏掉了这次重复，历史流程用短窗口识别补到了证据 | 时间顺序无法决定保留哪一遍。对上下文或识别有疑问时保留并标记，以这次例子验证应用能停在安全状态。 |
| T3 的三次 RPC 开头与 Swarm 的不完整词 | 历史 ASR 或旧版字幕有合并短重读的情况，局部证据比全文识别更细 | 候选发现和切点判定分别验收。全文转写里看不见重复时，上报覆盖状态，并保留原声。 |

11 个历史决策中，有 10 个保留了较晚的替代片段。按既有的词时间，这 10 个片段从起读到读完约为 0.88 至 10.30 秒，中位数 3.18 秒。这段时间是用户实际在说话的长度。剪辑只能在替代内容已经说完后确认，识别和定位切点还可能需要额外时间。录制界面可以在发现回读时先提示，等证据齐备再更新整理预览。

### 新录验收顺序

首次建议用下面一组场景在本机录一段有摄像头和声音的中文口播，在原文件上做人工标注。调过规则或阈值以后，再录一份独立样本验证结果。每条标注记下原片 ID、稿件版本、源时段、应保留的实际说法、应删除或待试听的区间，以及剪完以后字幕的预期位置。

| 场景 | 期望行为 |
| --- | --- |
| 说到半句重来，例如先说“这版有三个……”再说完“这版有两个变化” | 即时标一个重录候选。第二遍完整且切点清楚后，自动把第一遍移出整理版，保留实际的“两个”。 |
| 同一段连错两遍，第三遍完整 | 整理版只有完整的一遍，且开放逐刀撤销。第一遍或第二遍有独有的话时，保留并标记对应区间。 |
| 刻意重复“真的真的很重要”，或者不同段落恰好都有“我们回到预览” | 两处语音仍在。提词器按上下文保持当前段，避免跳到后面重名的句子。 |
| 改一个词、读漏一项或额外补一句 | 差异区显示替换、漏读或新增，原稿快照保留。成片字幕和文稿反映实际保留的口播。 |
| 夹英语专名、犹豫后继续、字幕结果反复修订 | 高亮可以稍晚。识别不稳定的内容不触发剪辑。 |
| 进入录制后拍一下手，中途暂停或重念，最后再拍一下手 | 成片前后两处拍手保持音画对应，重录处使用同一份剪辑计划裁两条轨道，字幕不漂移。撤销指定的一刀时重建该刀和后续时序。 |

把时间指标拆开记录。跟读延迟从某句实际说出到对应提示更新，剪辑计算延迟从完整替代结束到候选确认，另记停录到整理版可试听的时间。分别记录中位数和 P95。自动应用的第一条放行条件是在新样本中没有已确认的误删，并且明显、完整的重录确实自动应用。若证据或时间精度达不到目标，维持跟读和差异预览，将剪辑候选交给停录后的试听处理。这个阶段的真实中文 SpeechAnalyzer 实测、自然切点评审以及真人音画同步仍待验证。

## 是否内嵌 Agent

**首版由应用外的 Agent 发起任务。** Codex、Claude Code 或 Studio 可以准备稿件并在录后处理。独立应用拥有录制状态和用户操作。实时电平、镜像、滤镜和暂停不经语言模型。需要智能化时，先做有确定输入输出的功能，例如按稿件找当前位置、起始静音提醒、录后字幕校对或重录建议。现有 Studio 已使用 Pi Durable 并有工具注册、SQLite 对话存储和工作区逻辑，可作为先验证录后智能功能的客户端。 [Studio 运行时](../../app/src/lib/server/runtime/session.ts)

| 应用内的需求 | 可评估的方向 |
| --- | --- |
| 短的、可预览的文本建议 | Foundation Models 或由外部 Agent 调用，配合显式“生成建议”按钮与原稿快照 |
| 应用内需要自己的聊天、工具调用或多模型 | Pi TypeScript SDK 适合应用拥有并展示自己的 Agent 会话。Codex SDK/app-server 或 Claude Agent SDK 更适合明确选择某一家时。需要验证进程打包、登录、授权、费用和文件权限。 [Pi SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md) · [Codex SDK 与 app-server](https://developers.openai.com/blog/codex-as-a-platform) · [Claude 认证规则](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) |
| 多步录后任务跨重启，需要恢复 Agent 工作 | 再考虑 Pi Durable 的持久化与重试。现有 Studio 的版本可供验证，独立应用需决定自己的运行时和升级策略。媒体恢复仍由录制服务管理，重试只从已发布或可恢复的媒体继续。 [Pi Durable](https://earendil.com/posts/pi-durable/) |

若采用内嵌 Agent，第一组工具可限于读取本次稿件、取回选片、开始转写或输出一份可预览的文字建议。工具访问范围由应用传入，采集控制继续留在录制窗口。第三方模型调用应配置素材访问与发送边界。只有本次操作获准使用的内容才进入对应服务。

### 原生应用里的 Pi 辅助进程

这里的 Pi SDK 指 Pi 的 TypeScript SDK，Pi Durable 是另一个可选运行时。两者都可以由原生 Mac 应用调用。建议随产品需要另行打包 Node 辅助进程，由 Swift 通过 `Process` 和管道启动。使用随应用签名的固定路径，按需启动。管道以版本化 JSON Lines 传请求、状态、流式事件和取消命令，录音录像继续由 Swift 的媒体服务持有。辅助进程读取已选素材或调用应用允许的工具，不接管设备。Studio 的 macOS 打包过程已采用固定版本、校验散列并随应用分发的 Node 24，独立应用可以借鉴这个做法。 [现有打包脚本](../../app/desktop/prepare.mjs) · [Swift Process](https://developer.apple.com/documentation/foundation/process)

```text
SwiftUI → Swift 媒体服务 → 摄像头、麦克风和素材
   ↕ JSON Lines
Node 24 辅助进程 → Pi SDK 或 Pi Durable → 用户配置的模型、获准的录后工具
```

**本机探针。** 在 M3 Mac 的一个独立临时目录里，Swift 通过组装好的临时应用目录按绝对路径启动 Node 24.22.1，子进程的 PATH 只含系统目录。Pi SDK 1.5.2 建立了一个未启用默认工具的会话。Pi Durable 1.5.2 在 SQLite 保存了会话和一个测试任务的休眠检查点。第一次进程退出后，再启动辅助进程取回的是同一个会话，测试任务从检查点运行到完成。探针使用合成任务和空工作区，实际模型请求、联网工具、签名公证和正式安装包仍需验证。

| 场景 | 工程难度 | 主要工作 |
| --- | --- | --- |
| Pi SDK 处理一次录后建议 | 接通难度低，产品交付中等 | 启动辅助进程，封装一个明确的业务请求，如根据已选 Take 的转写给重录建议。补上模型凭证、流式回传、取消与超时、可用工具清单和安装包。 |
| Pi Durable 持久化多步录后任务 | 中等偏上 | 在上述工作之外管理 SQLite 目录、单个执行方、恢复和升级。用交接 ID 及任务 ID 做幂等键。验证中断后各步骤是否能安全重跑，结果如何去重和确认。 [Pi Durable 恢复说明](https://github.com/earendil-works/pi/blob/main/packages/durable/README.md#persist-and-resume) |
| Agent 持续监听或替用户自动恢复采集 | 与录后 Agent 集成是独立的产品需求 | 录制第一版沿用用户操作触发。需要自动继续的录后工作从已提交的媒体和交接清单恢复。 |

接入路径已经验证到进程边界和本地持久化。产品化的主要成本在随包分发与升级、授权和任务生命周期。正式集成时从能单独读交接清单的录后建议开始。需要持久化任务时，再增加恢复、清理和升级测试。首版只需保持录制会话契约与这条工具边界稳定，暂时无需随包携带 Node 或 Pi。

## 开发交接与验收

以下工作可由不同 Agent 分别负责。先共用请求与清单的字段约定，再各自走通一条可验收路径。

| 工作包 | 依赖 | 交付与验收 |
| --- | --- | --- |
| A · CLI、会话和交接契约 | 已确认的首版平台与通知范围 | 用假媒体验证冷启动与已打开时接稿、相同 ID 重放、冲突、取消、等待超时、录后提交、重启恢复、拒绝越界、Agent 能从同一项目读取。保存一组请求和回执 fixture 供其余任务复用。 |
| B · 原生录制和大预览 | 可与 A 并行，但在合并前共用状态和 ID | 首先录同一时间轴的麦克风与摄像头，在大预览确认构图，暂停与继续后试听并选中一条。验证权限拒绝、设备拔出、强退、文件名含空格和中文，以及移动或删除产物后的行为。 |
| C · 系统转写适配 | 可先离线用既有素材，与原生 UI 独立 | 用 WAV 或带音轨视频读取语音，验证资产下载、离线再跑、普通话夹英文、粤语与时间粒度。输出转写、字幕和与现有后端的比较记录。满足时序契约后接入 `transcribe_audio`。 |
| D · Codex 与 Claude Code 对接 | A 的 CLI 和回执稳定后。真实视频验收依赖 B | 两个本机 Agent 各自传一份稿、打开同一个应用、拿到正确的已选媒体。模拟 Agent 提前断开、任务超时、用户晚录和查询重试。主动通知如纳入首版，单独记录每个宿主的受理和实收证据。 |
| E · 背景和美颜迁移 | B 有稳定的像素缓冲和编码边界后 | 从原画面及背景虚化、换图开始，再逐项比较面部美颜。分别验收实时预览、原片、导出和恢复原画面，覆盖遮挡、侧脸、低光与录制时热负载。 |
| F · 连续跟读与实际口播差异 | C 有稳定的流式时间范围，B 提供同一音频源 | 首先验收句级高亮、跟丢后的恢复和稳定的增删替换显示。记录延迟、误跳率与词级时间可用性。 |
| G · 重录候选和同步成片 | 可先用现有原片离线验证，与 F 的实时界面解耦 | 重放标注的中文口播样本，输出重录区间、可撤销的剪辑计划、同步音视频和最终字幕。达到质量门槛后，把可靠候选接回实时界面。 |

建议首先在这台 Mac 上用项目内的真实中文稿做一次最短验收。从已有 Codex 聊天发起，录两条并提交第二条，关闭录制应用后重取同一交接 ID，再验证选片实际可播放。随后用 Claude Code 复现一次。同步精度、中文定时字幕质量和美颜移动追踪属于后续真机验收，本次调研只核对了现有实现、公开接口和本机能力探针。
