# Boring Video Studio desktop

A local chat agent for making videos. The first version reuses ChatOllama's
SvelteKit application, Electron shell and pi durable runtime. It includes
streaming conversations, native file/shell tools, Stop, durable history, model
configuration, supported provider-account login, and all 13 Boring Video skills.

## Run

Use Node **24** and pnpm **10.8.1** from this directory:

```sh
pnpm install --frozen-lockfile
pnpm desktop:dev
```

On first launch choose **Connect a model**. In Settings → Providers, add a
provider, supply its API key or complete account login, choose a model and set
the connection as default. Then start a conversation:

```text
$boring-video 帮我把一个想法做成视频，先和我讨论选题。
```

Providers with fixed public endpoints have their URL prefilled. The pinned
pi-ai catalog includes OpenAI, Anthropic, Google, DeepSeek, Moonshot/Kimi,
MiniMax (international/China), Mistral, Groq, xAI, OpenRouter, NVIDIA,
Hugging Face, Together, Qwen token plans, Z.AI and others. Account sign-in
options reflect the installed pi-ai adapters. They do not mean every consumer
subscription grants API access. Real account entitlements must be checked with
the selected provider. A custom connection accepts a base URL, API key and
model ID, including local Ollama/LM Studio endpoints and compatible gateways.

The default imported local-model connection is retained from upstream; replace
it or set your newly added connection as the default before chatting.

## Skills and production tools

`../skills/boring-video/` is the only maintained source. `pnpm skills:bundle`
copies manifests, scripts, references and assets into ignored `resources/skills/`.
Development, tests and builds run this step automatically. Packaging includes
these resources; installed apps never depend on the checkout's absolute path.
Built-in skills are available immediately and can be excluded per conversation.
User-installed skills remain separate and persist across app updates.
Built-in skill names take precedence over imported skills with the same name.

Model access and planning skills alone do not install the video production
toolchain. HyperFrames and its skill, Node/npm, and any selected media/voice
dependencies must be available to the local agent. Start with
`$setup-boring-video-skills` to check the environment. Optional MiniMax TTS and
self-recorded narration have their own runtime requirements. The first release
does not bundle HyperFrames, Python, FFmpeg, browser automation, or a media
generation subscription.

## Modes

The mode switcher at the top of the sidebar moves between three workspaces:

- **Chat** – conversations with any skill.
- **Narration** – the macOS narration recorder.
- **剪辑仔** (`/cut`) – a video-cut workspace. A new cut takes a brief, a format
  and source footage (absolute file paths or links), then starts a pi
  conversation that runs the `video-cut` skill in that conversation's `cut/`
  folder. The conversation uses the model chosen in its panel, so ChatGPT/Codex
  account sign-in, API-key providers and custom endpoints all work.

剪辑仔 reads the project through `cut/cut-project.json`, the contract in
[`video-cut/references/cut-project.md`](../skills/boring-video/video-cut/references/cut-project.md).
Every fact has one home: structured facts in the record, timing in the
HyperFrames entry, reasons in `BRIEF.md`. `NARRATION.md` and `CUTLIST.md` are
rendered from the record, and the app renders the same bytes to catch a hand
edit. The skill's `cut_project.py check` and the app apply the same rules, and
the header lists every difference. 剪辑仔 shows three previews:

- **Theme 主题** – the whole HyperFrames composition in the app's own player,
  with the palette, type specimens, style frames and sources.
- **Scenes 场景** – each scene in its slot of the same composition, with its
  narration and recorded voiceover, original-audio extracts (auditioned from the source file) and
  approve / request-changes. A decision is recorded against the scene's
  content and sends a message to the agent. If the scene changes later, the
  approval is marked as applying to an earlier version.
- **Video 成片** – exported MP4s with their versions.

The player follows HyperFrames' render contract. It loads the entry and the
scene files it mounts in a sandboxed iframe with a local GSAP copy, and seeks
every registered timeline to the playhead each frame. That gives play/pause,
frame steps, scrubbing and loop without HyperFrames Studio. The iframe runs with
an opaque origin and cannot fetch, so project HTML written by the agent cannot
call the app. Remote fonts and network media do not load in previews. Preview
media sync is best-effort; the exported MP4 is the reference for sound and
picture. Header notes list any difference between the record and the files.

## Data

macOS desktop data is separate from ChatOllama:

```text
~/Library/Application Support/Boring Video Studio/backend/
```

Override with `BORING_VIDEO_DATA_DIR`. Settings, credentials, SQLite sessions,
user skills and conversation workspaces live here. Each conversation writes
projects under `sessions/workspaces/<conversation-id>/`. Native tools execute
with the local user's permissions. Credentials are in private local storage,
not macOS Keychain; backend credentials are omitted from settings API reads.
Back up the complete data directory with the application stopped.

## Develop and verify

```sh
pnpm dev                 # Browser development on localhost
pnpm check               # Svelte and TypeScript
pnpm test                # Runtime/API/recovery/provider tests, local fixtures
pnpm test:ui             # First launch, provider configuration and real pi chat
pnpm build               # Production SvelteKit + startup bundle
pnpm desktop:prepare     # Stage production backend, skills and checked Node 24
pnpm desktop:package     # macOS DMG + ZIP for this machine's architecture
pnpm desktop:smoke       # Test the packaged app outside this checkout
```

Run tests/builds sequentially: several upstream integration tests rebuild the
production application. Packaging currently targets macOS arm64/x64. Local
artifacts are unsigned development builds; signing/notarization and automatic
updates are not configured. `release/`, `.desktop/`, `data/` and test screenshots
are ignored. No live provider call or paid media generation is needed by the
test suite. Real provider login and paid video production require user testing.

See [upstream provenance](UPSTREAM.md) and [license](UPSTREAM-LICENSE).
