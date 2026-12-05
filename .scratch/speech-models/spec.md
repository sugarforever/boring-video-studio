# Spec: Sealed Credentials and Speech Models

Status: ready-for-agent

Vocabulary: [Providers and Models glossary](../../docs/contexts/providers/GLOSSARY.md).
Decisions: [ADR-0005](../../docs/adr/0005-credentials-sealed-by-a-data-key-file.md),
[ADR-0006](../../docs/adr/0006-speech-runs-through-app-tools.md).

## Problem Statement

Every Credential the app holds is plaintext: API keys and sign-in tokens in
`app.sqlite` (`provider_credentials`, and `apiKey` inside the `providers`
setting), MCP server environments and headers in `settings`, and each
session's MCP configs and resolved endpoint (with its `apiKey`) copied to
`data/sessions/<id>.mcp.json` and `<id>.endpoint.json`.

Speech is not part of the app. Synthesis runs only through the `minimax-tts`
skill, which reads `MINIMAX_API_KEY` from the agent's shell environment, so the
key must be exported before the app starts and the agent can read it back.
Transcription runs inside `record-narration`'s script with local faster-whisper,
with no way to choose a cloud model. Nobody can list or audition Voices in the
app, and a Production has no recorded Voice choice.

## Solution

1. **Sealed Credentials (ADR-0005).** One data key, from
   `BORING_VIDEO_SECRET_KEY` or a 0600 `secret-key` file in the data directory,
   seals every Credential with AES-256-GCM, bound to its slot. The same code runs
   the desktop app, `pnpm dev` and tests. A Provider with no saved Credential
   falls back to its conventional environment variable (pi-ai's names); a saved
   Credential wins. pi-ai keeps using the injected `CredentialStore`.
2. **Provider Capabilities.** A Provider is one account with one Credential and
   one or more Capabilities: Chat, Synthesis, Transcription. The app's catalog
   declares them for built-in Providers; the user ticks them for a custom one.
   Several Providers may share a vendor. Each choice in the UI lists only
   Providers with the matching Capability.
3. **Speech Models.** The app's speech catalog, MVP:

   | Capability | Provider (pi-ai id) | Speech Models |
   |---|---|---|
   | Synthesis | MiniMax (`minimax`), MiniMax (China) (`minimax-cn`) | MiniMax speech models; Voices listed from the account |
   | Transcription | Groq (`groq`) | `whisper-large-v3`, `whisper-large-v3-turbo` |
   | Transcription | none (local) | faster-whisper `small`, `medium`, `large-v3` |

   Only Transcription Speech Models that return word timings are offered.
   OpenAI is left out: `whisper-1`, its only such model, shuts down on
   2027-02-26.
4. **Settings › Speech.** The default Synthesis Speech Model and Voice (a
   Preference) and the default Transcription Speech Model and language. Voice
   picker: filter by language and kind (system, cloned, generated), the
   account's own Voices first, refresh; **Audition** synthesizes one sample
   sentence on demand (the Production's first Narration sentence when there is
   one, else a default sentence for the language, editable), cached by Voice and
   text.
5. **App tools for the agent (ADR-0006).** `list_voices`, `synthesize_speech`,
   `transcribe_audio`. The backend resolves the Speech Model and Voice (the
   Production's Brief, else Settings), uses the Credential, and writes inside
   the session's working folder. The agent never chooses the model and never
   sees a Credential.
   - `synthesize_speech({ text, output, voice? })`: the whole text, long text
     handled inside the adapter; writes the audio and sentence subtitles (SRT)
     from the vendor's own timings; returns paths and duration. In a
     Production, full synthesis is refused until the Narration is approved
     (What to Say passed); before that only an audition-length sample is
     allowed.
   - `transcribe_audio({ audio, output, language })`: writes the transcript in
     `record-narration`'s `transcript.raw.json` shape (`words` with `start`,
     `end`, `word`, optional `probability`; `segments` with `id`, `start`, `end`,
     `text`; `language`, `model`) plus `subtitles.raw.srt`, whichever model ran.
6. **A Production's Voice.** A Production may override the default Voice; its
   Brief records the Voice in use and where it came from (Preference or this
   Production).
7. **Skills.** `minimax-tts`, `record-narration` and `video-cut` call the app
   tools when they exist and keep their scripts and environment variables for
   runs outside the app.

## Out of scope

- OpenAI (and other) Synthesis or Transcription adapters beyond the table.
- Code signing, notarization, and wrapping the data key with `safeStorage`
  (ADR-0005's upgrade path).
- Migrating existing plaintext Credentials (no users yet): old rows are ignored
  and the user signs in again.
- Fixing the packaged app's missing host tools (Python, ffmpeg) on PATH; local
  faster-whisper keeps today's requirements.

## Tickets

| # | Ticket | Blocked by |
|---|---|---|
| 01 | Sealed Credential store: data key file, seal and open, `CredentialStore` and API key reads go through it; MCP server environments and the per-session `.mcp.json` hold no plaintext | |
| 02 | Environment fallback: a Provider without a saved Credential reads its conventional variable; Settings shows where a Credential comes from | 01 |
| 03 | Provider Capabilities: catalog declares them, custom Providers tick them, choosers filter by them | 01 |
| 04 | Speech catalog, Settings › Speech defaults, and the speech settings API | 03 |
| 05 | MiniMax Synthesis adapter: list Voices (cached, refresh), synthesize with subtitles, long text | 04 |
| 06 | Voice picker with Audition in Settings › Speech | 05 |
| 07 | `list_voices` and `synthesize_speech` tools, with the Narration Approval rule in a Production | 05 |
| 08 | Transcription adapters (Groq, local faster-whisper) and the `transcribe_audio` tool | 04 |
| 09 | A Production's Voice override, recorded in its Brief | 06, 07 |
| 10 | Skills call the app tools: `minimax-tts`, `record-narration`, `video-cut` | 07, 08 |

## Testing

Seams to agree before writing tests (TDD):

- **Credential store** (`CredentialStore` and the settings API): what is
  written is not readable in `app.sqlite` or session files; round-trip,
  sign-in refresh through `modify`, a wrong or missing key refuses rather than
  returning plaintext, environment fallback order.
- **Speech settings HTTP API**: defaults, Capability filtering.
- **Adapters at their HTTP boundary**, with a fixture server standing in for
  MiniMax and Groq (as the UI suite's fixture chat model does); local
  faster-whisper behind a fake runner.
- **The tools through a session**: model resolution order, working-folder
  containment, the Approval rule, output shapes.
- **UI suite**: Settings › Speech and the Voice picker with Audition against the
  fixture server.

Run `pnpm check`, `pnpm vitest run` and `pnpm test:ui`.
