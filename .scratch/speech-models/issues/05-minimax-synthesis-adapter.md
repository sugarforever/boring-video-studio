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

- [ ] Voice listing maps every Voice type the fixture returns.
- [ ] A text longer than one request's limit comes back as one audio file and
      one SRT whose cue times match the joined audio.
- [ ] Synthesis writes only inside the destination it is given.
- [ ] `pnpm check` and `pnpm vitest run` pass.
