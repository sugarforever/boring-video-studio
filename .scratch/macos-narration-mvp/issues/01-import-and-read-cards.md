# 01: Import a Script and read it Card by Card, with session recovery

**What to build:** A narrator creates a RecordingSession by pasting text or
importing a `.txt`/`.md` file (drag-in included only if it reuses the simple
file path). The Script is split into Cards by blank-line paragraphs with text
preserved verbatim. They can edit a Card's text, reorder Cards, and split/merge
Cards **while no Takes exist**. They read Cards on a teleprompter page showing
the current Card, a next-Card peek, and previous/next navigation. The
RecordingSession persists to the app backend data directory, separate from Pi
conversation history, and reopening it restores every Card and its order. No
audio capture in this ticket.

**References:** `.scratch/macos-narration-mvp/spec.md` (User Stories 1–12, 38–39;
Implementation Decisions: RecordingSession service, Storage); `GLOSSARY.md`
(Card, Script, RecordingSession); `docs/adr/0001-swift-sole-audio-capture-owner.md`
(audio capture arrives in ticket 02; no microphone here).

**Blocked by:** None (can start immediately).

**Status:** ready-for-human

**Verification (runnable):** `pnpm test` (vitest) over the RecordingSession
business interface; `pnpm test:ui` / Playwright for import → edit → navigate →
reopen; `pnpm check` clean.

- [x] Paste text and `.txt`/`.md` file import each create a RecordingSession; drag-in only if it reuses the file path.
- [x] Script splits into Cards by blank-line paragraphs; text preserved verbatim (never rewritten).
- [x] Edit text, reorder, and split/merge Cards when the Card has no Takes; Card IDs stay stable across edits.
- [x] Reading page shows the current Card + next-Card peek + previous/next navigation.
- [x] RecordingSession persists under the app backend data dir, separate from Pi history; reopening restores Cards and order.
- [x] `pnpm test`, `pnpm test:ui` and `pnpm check` pass for the above.

## Comments

Implemented on `codex/macos-narration-mvp` (from `eefdce1a`). RecordingSession
business interface in `app/src/lib/server/narration/sessions.ts` (its own
`narration.sqlite`, separate from Pi's `app.sqlite`): `create` / `createFromFile`
(`.txt`/`.md`), blank-line Card split kept verbatim (indentation preserved),
`editCardText` / `reorderCards` / `splitCard` / `mergeCards` with stable Card
ids, `list` / `get`. HTTP at `/api/narration/recording-sessions`; reading page at
`/record` (current Card, next-Card peek, prev/next, edit/split/merge/reorder,
reopen). Drag-in deferred (not the simple file path). Audio/Takes/Selection/
export remain out of scope for this ticket.

Tests: 13 vitest cases over the business interface (`app/tests/narration-sessions.spec.ts`);
`pnpm test:ui` smoke extended with import → edit → navigate → split → reopen.
Reviewed Standards + Spec against `eefdce1a`; findings fixed (GLOSSARY-safe
naming, 404-vs-400 Card errors, verbatim split, Split UI control).

Not covered here (separate on-device acceptance): real microphone capture,
audio quality, and running the packaged `.app` outside the repo.
