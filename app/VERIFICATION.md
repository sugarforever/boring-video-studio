# MVP validation · 2026-11-25

Validated locally on macOS arm64. Source development used Node 24.7.0; the
packaged backend includes checksum-verified Node 24.22.2.

- `pnpm check`: 0 errors, 0 warnings.
- `pnpm test`: 24 files, 129 tests passed. Uses real pi durable sessions,
  SQLite, native tools and local protocol fixtures, including crash recovery,
  Stop, provider protocols/authentication storage, request idempotency and
  skill discovery/exclusions. Five inherited identity/list assertions failed
  on the initial run, were updated for this app, and passed in the full rerun.
- `pnpm build` (through `desktop:package`): production frontend, backend and
  all 12 bundled skills built successfully. Upstream Rollup emitted a
  nonfatal PURE-comment/source-map warning; Node emitted its SQLite
  experimental warning.
- `node scripts/smoke-ui.mjs`: fresh-launch model setup, provider default URL,
  account-login options, API key/model discovery, default selection, real pi
  conversation, skills context, history reload and built-in skills UI passed.
  A duplicated OAuth/API-key provider link initially required a more precise
  test locator; the corrected script passed.
- `pnpm desktop:smoke`: passed against the packaged `.app` relocated outside
  the repository, with spaces in installation/data paths. Verified window
  reopening, single-instance ownership, authenticated localhost backend,
  streaming chat, native skill/supporting-file reads, Stop and restart
  persistence. The inherited smoke also verifies retained backend MCP and
  knowledge integration.
- Independent read-only code review found no blocking defects. Imported
  skills with a built-in name are hidden by built-in precedence; this is
  documented and can be improved to an explicit import conflict later.

Screenshots are in ignored `test-results/`; build artifacts are in ignored
`release/`. The desktop targets macOS arm64 in this validation. x64 packaging
is configured but was not exercised. Developer ID signing is explicitly
disabled for local MVP builds; notarization and automatic updates are not
configured. Live provider logins, paid model requests and end-to-end video
production were not exercised. HyperFrames and optional media/voice runtimes
remain separate dependencies, as described in README.md.

# 剪辑仔 mode · 2026-12-02

Validated locally on macOS arm64 with Node 24.22.1.

- `pnpm check`: 0 errors, 0 warnings.
- `pnpm test`: 31 files, 196 tests passed. New: `cut-preview` (start
  resolution, timecodes, entry outline, preview document and sandbox policy),
  `cut-project` (contract checks, record paths, scene digests, traversal and
  symlink escapes), `cut-sessions` (intake, source validation, reviews bound to
  scene versions, persistence, HTTP routes, ranged file and source serving). The
  bundled-skill count assertion moved from 12 to 13 for `video-cut`.
- `python3 -m unittest discover -s tests` in `skills/boring-video/video-cut`:
  6 tests passed (`cut_project.py init/sync/check` on the shared fixture).
- `pnpm build`: passed.
- `pnpm test:ui`: passed, now with 13 built-in skills and a 剪辑仔 step (mode
  switcher from the narration recorder to the cut intake).
- Manual check in Chromium (Playwright) against `vite dev` with the
  `tests/fixtures/cut-project` record, a generated source clip and an ffmpeg
  review export. Theme preview: scene 1 title, scene 2 chart with its
  `data-variable-values` headline and the root progress line all matched their
  timelines at scrubbed times; playback advanced in real time. Scenes: the
  scrubber was limited to the scene slot (4–10 s) and the extract played from
  the source file. Video: the MP4 loaded, reported 1920×1080 · 10 s, and sought
  by range. Layouts checked at 1440 and 900 px, including the assistant
  drawer. A new cut created a real pi conversation with the `$video-cut`
  intake. The configured placeholder Ollama model was not running, and the
  panel reported the failed run.
- Found and fixed during the check: scene scripts that declare the same
  top-level names (`const tl`) now each run in a block scope.

Not exercised: a full `video-cut` run with a live model, ChatGPT/Codex sign-in,
and the packaged Electron app. The in-app Claude browser pane refuses sandboxed
subframes (`ERR_BLOCKED_BY_CLIENT`); Chromium and Electron load them.

## One home for every fact · 2026-12-02

`NARRATION.md` and `CUTLIST.md` became views rendered from `cut-project.json`
(`cut_project.py render`, run by `sync` too), scenes gained a measured
`voiceover`, and the theme must name colours and typefaces the composition
uses.

- `pnpm test`: 31 files, 200 tests passed. The app's renderer matches the
  fixture views written by the Python renderer byte for byte. Hand-edited and
  missing views, WAV duration mismatches, a voiceover longer than its scene,
  and unused palette colours or typefaces are each reported.
- video-cut skill tests: 11 passed, against the same fixture views.
- `pnpm check`, `pnpm build`: passed.
- Manual check: the seeded project without views showed two record errors.
  Adding an ffmpeg-recorded voiceover to the record and running `render` and
  `check` returned it to "Record conforms", and the scene view played the
  3.6 s voiceover.
