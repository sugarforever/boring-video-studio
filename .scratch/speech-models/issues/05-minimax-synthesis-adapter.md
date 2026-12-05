# 05: MiniMax Synthesis adapter

**What to build:** the backend's Synthesis interface and its first adapter,
ported from `skills/boring-video/minimax-tts/scripts/minimax_tts.py`:

- **List Voices** (`/v1/get_voice`, all types) as Voice records: `provider`,
  `id`, `name`, `language`, `description`, `kind` (system, cloned, generated),
  and vendor fields in `extra`. Cached per Provider; refresh on demand.
- **Synthesize** (`/v1/t2a_v2`, sentence subtitles enabled): audio plus an SRT
  built from the vendor's subtitle timings. Long text is split at paragraph or
  sentence boundaries under the service limit, the parts joined, and the SRT
  offsets shifted and renumbered (the rules in the skill's
  `references/long-narration.md`), so callers pass the whole text.
- Base URL from the Provider: `minimax` → `https://api.minimax.io`,
  `minimax-cn` → `https://api.minimaxi.com`.
- Errors carry MiniMax's status code and message, never the Credential.

**Blocked by:** 04

**References:** `spec.md` (Solution 3), ADR-0006, the `minimax-tts` skill and
its tests, <https://platform.minimax.io/docs/api-reference/speech-t2a-http>.

**Seams (agree before writing tests):** the Synthesis interface, against a
fixture HTTP server standing in for MiniMax.

**Status:** ready-for-agent

- [x] Voice listing maps every Voice type the fixture returns.
- [x] A text longer than one request's limit comes back as one audio file and
      one SRT whose cue times match the joined audio.
- [x] Synthesis writes only inside the destination it is given.
- [x] `pnpm check` and `pnpm vitest run` pass.

**Done (2026-12-05):** `app/src/lib/server/speech/voices.ts` defines the
`Synthesis` interface (`listVoices`, `synthesize`) and the `Voice` record.
`app/src/lib/server/speech/minimax.ts` is the MiniMax adapter:

- Voices from `/v1/get_voice` (`voice_type: all`): cloned, then generated, then
  system; `name` is `voice_name` or the id; `description` joins MiniMax's
  array; a system Voice's `language` comes from its id prefix
  (`Chinese (Mandarin)_…`), otherwise `null`; other vendor fields go in
  `extra`.
- Synthesis through `/v1/t2a_v2` with sentence subtitles, hex MP3. Text over
  3,000 characters (MiniMax recommends streaming above that; its hard limit
  is 10,000) is split by `speech/text.ts`: a paragraph end in the second half
  of the window, else the last sentence end, else a comma or space, else a
  hard cut. Parts are joined byte for byte (an ID3 tag dropped after the
  first part); cues are offset by each part's `audio_length` and renumbered.
- Writes `<name>.mp3`, `<name>.srt` and `<name>.json` (model, Voice, parts
  with trace ids, no Credential) inside the destination only: the name is a
  plain file stem, existing results are never overwritten, and the folder is
  checked before any paid request. Files are written beside their place and
  moved in together.
- Errors (`SPEECH_PROVIDER`, 502) carry MiniMax's status code and message with
  the key redacted; API calls refuse redirects; URLs must be HTTPS (loopback
  HTTP for tests).

`app/src/lib/server/speech/synthesis.ts` resolves a saved Provider
(`synthesisFor`, `providerVoices`): region base URL
(`minimax` → `api.minimax.io`, `minimax-cn` → `api.minimaxi.com`), the
Provider's Credential (saved or environment), Voices cached per Provider
until `refresh` or a changed Credential. `BORING_VIDEO_MINIMAX_BASE_URL`
points every MiniMax Provider at a fixture server (tests, the UI suite).
Only checked against the fixture (`tests/fixtures/minimax-server.ts`); no
paid call was made.
Tests: `tests/minimax-synthesis.spec.ts`.
`pnpm check` 0/0, `pnpm vitest run` 306/306.
