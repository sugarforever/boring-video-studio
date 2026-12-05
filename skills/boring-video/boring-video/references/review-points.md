# Review Points and Gates

The user's judgment holds the work back at four Review Points: **What to Say**, **How It Sounds**, **Picture**, and **Whole Video**. [The artifact declaration](artifacts.md) says which Artifacts belong to each; every other Artifact (research, `BEATS.md`, `SCENES.md`, `STORYBOARD.md`, `PUBLISHING.md`) is Intermediate and never stops the work. The user reviews and approves in Boring Video Studio. Its review files are described in [review-files.md](review-files.md).

## Approval is the user's, and lives in one place

Boring Video Studio records an Approval when the user selects Approve in a Review or chooses Use as is for an [imported Article](article-import.md). It is recorded in `review/manifest.json` and bound to the exact bytes the user reviewed. Never write approval state yourself: no `status: approved`, `approved_at`, `approved_digest`, author approval status, or `draft` lifecycle field in any Artifact, index, or project manifest.

Any change to an approved file makes its Approval Stale. There is no "non-material edit" that keeps an Approval. Revise freely when the work needs it; the user re-approves the new version.

Lineage digests are still yours to keep. A child Artifact may record the SHA-256 of the parent file it was made from (for example `source_digest`), so a later reader can tell which version it follows. Those digests are provenance, not approval.

## Gates

A Review Point's Gate passes the first time the user has approved every Artifact declared for it, each as it currently is. It then stays passed. Gates hold back only first-time progress: any Artifact may be commented on and revised at any time, even after the Video is approved.

Check a Gate with the review helper, run from the Production folder:

```bash
node <boring-video skill>/scripts/review.mjs gates
```

Before starting the first piece of work past a Review Point, check that its Gate has passed:

| Before you first start | The Gate that must have passed |
| --- | --- |
| `/to-scenes` (the first Scene), or recording or synthesizing the Voiceover | What to Say |
| `/to-video` rendering the Video | Picture, and How It Sounds when the Video uses a recorded Voiceover |
| Delivering the Video and Publishing Materials | Whole Video |

Within a Review Point, keep going. Draft Topic, Article, Storyline and Narration in one pass without waiting between them, so the user judges What to Say as a set. Intermediate Artifacts never wait for anyone. For an Article Starting Point, follow the [import choice](article-import.md) before writing the Storyline and Narration.

## Stopping at a Review Point

When every Artifact of a Review Point is ready, or you finish a Revision the user asked for, raise a Review Request and stop:

```bash
node <boring-video skill>/scripts/review.mjs request --review-point what-to-say --note "What changed and what to look at"
node <boring-video skill>/scripts/review.mjs request content/ARTICLE.md --note "Revised the ending as asked"
```

The Request appears in the user's Inbox. Its output repeats the Gate state. Then wait. The user's Review arrives as one message: every Comment with its Thread file, the Verdict, a summary, and the Gate state. Answer each Thread with `review.mjs reply`, revise what the Comments ask for, and raise a new Review Request for the revised Artifacts.

## Outside a Production

A folder is a Boring Video Studio Production when it holds `production.json`. Elsewhere there is no review manifest. Present each Review Point's Artifacts to the user in chat and wait for their go-ahead before passing it, but still write no approval fields.
