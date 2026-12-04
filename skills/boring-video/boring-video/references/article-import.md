# Article import

Read this when `production.json` records `startingPoint: "article"` and an
`articleImport` choice. Studio has saved the user's Markdown verbatim in
`content/ARTICLE.md`. Read it and `BRIEF.md` before working. Start with the
Article as the content master and trace every later claim back to it. An
Article Starting Point has no Topic prerequisite.

## Use as is

For `articleImport: "use-as-is"`, Studio records the supplied version's
Approval in `review/manifest.json` with `source: "user-provided"`. Keep the
Article unchanged, including its front matter. Use its exact digest when
writing `BEATS.md` with `/to-spec-beats`. Continue with `/to-narration` and
raise the Review Request for the Narration when it is ready.

## Adapt first

For `articleImport: "adapt-first"`, revise `content/ARTICLE.md` in place for
the video. Preserve the argument, material claims, and supporting evidence.
Raise a [Review Request](review-files.md#review-requests) for `article` and
wait. Apply requested revisions in the same file and request review again
until the current version has the user's Approval. Then follow
`/to-spec-beats` and `/to-narration` and request review of the Narration.
On resumption, use the manifest to see whether the current Article is already
approved and the Inbox files to see whether it is already awaiting review.

For either choice, advance beyond What to Say only when its [Gate](review-points.md)
has passed. Bring any later discovery that would change the argument back to
the user as a proposed Article revision.
