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

- [ ] With only the environment variable set, chat (and later speech) calls
      succeed and Settings reports "from `MINIMAX_API_KEY`".
- [ ] Saving a Credential overrides the environment; deleting it falls back again.
- [ ] No API response or log line carries the environment value.
- [ ] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.
