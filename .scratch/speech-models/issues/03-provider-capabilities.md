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

- [ ] The catalog API reports each built-in Provider's Capabilities.
- [ ] A custom Provider saves and reports the Capabilities the user ticked.
- [ ] Two Providers of one vendor can be saved with different Credentials.
- [ ] A Provider without `chat` does not appear in the conversation model chooser.
- [ ] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.
