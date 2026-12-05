# 03: Provider Capabilities

**What to build:** a Provider is one account with one Credential and one or
more Capabilities: `chat`, `synthesis`, `transcription`. The catalog declares
them for built-in Providers (MiniMax and MiniMax (China): chat and synthesis;
Groq: chat and transcription; every other built-in: chat). A custom Provider's
Capabilities are ticked by the user. Several Providers may share a vendor;
each is named. The conversation model chooser lists only Providers with
`chat`; the speech choosers (ticket 04) list only `synthesis` or
`transcription`.

**Blocked by:** 01

**References:** `spec.md` (Solution 2), glossary (Provider, Capability),
`app/src/lib/server/providers.ts` (`providerCatalog`),
`app/src/lib/contracts.ts` (`PublicProvider`), `SettingsPage.svelte`.

**Seams (agree before writing tests):** the providers HTTP API (catalog and
saved Providers); the model chooser's list.

**Status:** ready-for-agent

- [x] The catalog API reports each built-in Provider's Capabilities.
- [x] A custom Provider saves and reports the Capabilities the user ticked.
- [x] Two Providers of one vendor can be saved with different Credentials.
- [x] A Provider without `chat` does not appear in the conversation model chooser.
- [x] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.

**Done (2026-12-05):** `capabilities` and `catalogCapabilities(service)` in
`app/src/lib/server/providers.ts` (MiniMax and MiniMax (China) add synthesis,
Groq adds transcription, everything else chat only); the catalog reports them.
A built-in Provider always has its catalog's Capabilities, whatever is
submitted; a custom Provider stores the ticked ones (non-empty, unique, known,
chat by default). The default Provider must have chat, and
`resolveChatEndpoint` refuses a Provider without it (409
`PROVIDER_CANNOT_CHAT`). Settings shows Capability checkboxes for custom
Providers (at least one stays ticked), and hides "Set default" and model
discovery for a Provider without chat. The conversation model choosers
(`AgentPanel`, the chat page) list only Providers with chat. A speech-only
Provider's model list stays empty until ticket 04 adds Speech Models.
Tests: `tests/provider-capabilities.spec.ts`.
`pnpm check` 0/0, `pnpm vitest run` 293/293, `pnpm test:ui` 5/5.
