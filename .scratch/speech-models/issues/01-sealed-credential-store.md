# 01: Sealed Credential store

**What to build:** every Credential the backend keeps is sealed at rest
(ADR-0005). A data key comes from `BORING_VIDEO_SECRET_KEY`, else from
`<DATA_DIR>/secret-key`, created once with mode 0600 and exclusive create
(bb's `readOrCreateSecretFile`: a concurrent start reads the winner's key).
Values are sealed with AES-256-GCM, a fresh nonce each time, the slot as
associated data, in a versioned text form (`v1.<nonce>.<ciphertext>`).

Route every secret through it:

- `provider-credentials.ts`: `readCredential` and `credentialStore()` seal on
  write and open on read; the `credential_locks` lease is unchanged.
- `settings.ts`: `apiKey` and `credentialEnv` values sealed in the `providers`
  setting and the legacy `chat` / `embedding` rows.
- `mcp/config.ts`: MCP server `env` and `headers` values sealed in the `mcp`
  setting.
- `runtime/manager.ts`: the per-session `<id>.mcp.json` and
  `<id>.endpoint.json` (which held the resolved `apiKey`) written sealed, read
  back on resume.

Rows written before this change are not migrated: an unreadable or plaintext
value counts as no Credential.

**Blocked by:** none

**References:** `spec.md` (Solution 1), ADR-0005, bb
`packages/secret-storage/src/secret-file.ts` and
`bb-box/agents/plugins/model-access/seal.ts`.

**Seams (agree before writing tests):** the `CredentialStore` returned by
`credentialStore(slot)`; the settings and MCP HTTP API; the session manager's
resume.

**Status:** ready-for-agent

- [x] No API key, sign-in token or MCP environment value appears in plain text
      in `app.sqlite` or any file under `DATA_DIR/sessions`.
- [x] Round trip through `credentialStore(slot)`, including a sign-in token
      refreshed through `modify`.
- [x] A value sealed for one slot does not open for another; a wrong or missing
      data key yields no Credential, never ciphertext or plaintext.
- [x] Two backends starting at once on an empty data directory end with one key.
- [x] `secret-key` is ignored by git wherever a data directory can sit in the
      repo (`app/.preview-data*`, `app/data`).
- [ ] ChatGPT subscription sign-in works in `pnpm dev` and in the packaged app
      (mechanics covered by the sealed `CredentialStore` refresh test; a real
      sign-in needs the user's account).
- [x] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.

**Done (2026-12-05):** `app/src/lib/server/shared/secrets.ts` holds the data
key (`BORING_VIDEO_SECRET_KEY`, else `<DATA_DIR>/secret-key`, 0600, exclusive
create) and `sealSecret` / `openSecret` (AES-256-GCM, purpose as associated
data, `v1.<nonce>.<body>`), plus `sealRecord` / `openRecord` for environment
and header maps. Secrets are sealed field by field, so the rest of each record
stays readable: Credential slots whole (`credential:<slot>`), endpoint keys and
credential environments (`provider:<id>`, `settings:<kind>`,
`session:<id>:endpoint`), MCP environments and headers (`settings:mcp`,
`session:<id>:mcp`). Anything that does not open counts as absent.
Tests: `tests/secrets.spec.ts`, `tests/sealed-credentials.spec.ts` (scans every
file and SQLite table under the data directory for the secrets).
`pnpm check` 0/0, `pnpm vitest run` 284/284, `pnpm test:ui` 5/5.
