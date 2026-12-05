# 10: One review core for the app and the review helper

**What to build:** `skills/boring-video/boring-video/scripts/review.mjs`
repeats about 150 lines of the app's Thread file format, glob expansion,
Artifact catalog, manifest and Gate logic. Make one plain `.mjs` core with
JSDoc types in the skill package (the helper must run without the app) and
import it from the app through an alias.

**Trade-off to decide:** the app's build then depends on the skill package's
source. The file format is already a shared contract, and tests keep the two
in step today.

**References:** `spec.md`.

**Status:** ready-for-agent

- [x] Decision recorded on whether the app may import skill source.
- [x] One core module, used by the helper and the app.
- [x] The helper still runs from the bundled skill package alone.
- [x] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.

**Decision (2026-12-05):** the app may import skill source. The file format is
already a shared contract; one implementation removes the drift risk.

**Done:** `skills/boring-video/boring-video/scripts/review-core.mjs` (plain
JavaScript with JSDoc types, no dependencies) holds the Thread file format,
reading Threads, the Artifact declaration check, declared-path expansion with
folder containment, Artifact listing with digests, and Gate states. The
review helper imports it relatively; the app imports it as `$review`
(`kit.alias` in `svelte.config.js`), and the build inlines it, so the packaged
app does not read the skills folder for it. The app keeps what only it does:
the strict manifest reader and writer, Reviews, versions and Requests, and
its `ApiError`s. The helper now also refuses Artifacts that are symlinks out of
the folder and checks the declaration, as the app did.
