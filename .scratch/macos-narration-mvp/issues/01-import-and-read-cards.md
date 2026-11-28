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

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` (vitest) over the RecordingSession
business interface; `pnpm test:ui` / Playwright for import → edit → navigate →
reopen; `pnpm check` clean.

- [ ] Paste text and `.txt`/`.md` file import each create a RecordingSession; drag-in only if it reuses the file path.
- [ ] Script splits into Cards by blank-line paragraphs; text preserved verbatim (never rewritten).
- [ ] Edit text, reorder, and split/merge Cards when the Card has no Takes; Card IDs stay stable across edits.
- [ ] Reading page shows the current Card + next-Card peek + previous/next navigation.
- [ ] RecordingSession persists under the app backend data dir, separate from Pi history; reopening restores Cards and order.
- [ ] `pnpm test`, `pnpm test:ui` and `pnpm check` pass for the above.
