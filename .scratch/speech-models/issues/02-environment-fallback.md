# 02: Environment fallback for Credentials

**What to build:** a Provider with no saved Credential uses its conventional
environment variable, through pi-ai's `getEnvApiKey(providerId)` (for example
`MINIMAX_API_KEY`, `MINIMAX_CN_API_KEY`, `GROQ_API_KEY`). A saved Credential
always wins. Settings shows where each Provider's Credential comes from:
saved, environment (naming the variable, never the value) or none. The
legacy `CHAT_API_KEY` / `EMBEDDING_API_KEY` seeds keep working for the first
import only.

**Blocked by:** 01

**References:** `spec.md` (Solution 1), ADR-0005,
`@earendil-works/pi-ai` `env-api-keys.js`.

**Seams (agree before writing tests):** the providers HTTP API's public
Provider shape; the endpoint resolution used by the chat runtime and the speech
adapters.

**Status:** ready-for-agent

- [x] With only the environment variable set, chat (and later speech) calls
      succeed and Settings reports "from `MINIMAX_API_KEY`".
- [x] Saving a Credential overrides the environment; deleting it falls back again.
- [x] No API response or log line carries the environment value.
- [x] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.

**Done (2026-12-05):** `providerKey(provider)` in `app/src/lib/server/settings.ts`
resolves a Provider's key and its source: a saved Credential (sign-in, stored
key or credential environment) first, else for a built-in, non-custom Provider
in `api_key` mode the first variable pi-ai's `findEnvKeys(service)` names, else
none. `resolveChatEndpoint` and `authStatus` use it; the public Provider shape
gains `credentialSource` (`saved` / `environment` / `none`) and
`credentialVariable` (the name only). Custom endpoints never borrow a vendor
variable. Settings shows "From `MINIMAX_API_KEY`" in the Providers list and
"Using `MINIMAX_API_KEY` · enter a key to override" in the key field.
`tests/setup.ts` clears every vendor variable pi-ai knows before each test
file, so a developer's own keys never leak into tests.
Tests: `tests/credential-sources.spec.ts`.
`pnpm check` 0/0, `pnpm vitest run` 293/293, `pnpm test:ui` 5/5.
