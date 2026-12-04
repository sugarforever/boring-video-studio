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

**Status:** needs-info

- [ ] Decision recorded on whether the app may import skill source.
