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
