# Review files

A Production keeps the user's feedback as files in its own folder, so any agent can continue the work with every Comment visible. Boring Video Studio writes them; agents read them and reply with [the review helper](../scripts/review.mjs). Both go through one module, [review-core.mjs](../scripts/review-core.mjs), so they read every file the same way. Vocabulary: `docs/contexts/production/GLOSSARY.md` in the Boring Video Studio repository.

## Threads

Each Thread is one file, `review/threads/<thread-id>.md`, named by an id like `t1a2b3c4d`. It holds a Comment the user attached to an Artifact and the replies under it.

```markdown
---
id: "t1a2b3c4d"
artifact: "topic"
path: "content/TOPIC.md"
status: "open"
version: "<SHA-256 of the Artifact when the Comment was written>"
created: "2026-12-03T10:00:00.000Z"
quote: "the quoted words"
prefix: "text just before them"
suffix: "text just after them"
---

<!-- comment by=user at=2026-12-03T10:00:00.000Z -->
The user's Comment.

<!-- comment by=agent at=2026-12-03T10:05:00.000Z -->
The agent's reply.
```

- Every front-matter value is JSON.
- `artifact` and `path` name the Artifact as [the artifact declaration](artifacts.md) lists it.
- `quote`, `prefix` and `suffix` form the Anchor: the exact words of the Markdown source the Comment points at, with a little text on each side to tell repeated phrases apart. They are absent when the Comment is about the Artifact as a whole.
- A comment body line that would read as a `<!-- comment ... -->` marker is written with one extra leading backslash.
- `status` is `open` or `resolved`. Only the user resolves or reopens a Thread.

## The review manifest

`review/manifest.json` records every Review the user submitted, their Approvals, and the version of each Artifact they last reviewed. Boring Video Studio is its only writer: read it, never edit it.

```json
{
  "schema": "boring-video/review@1",
  "reviews": [
    {
      "id": "r1a2b3c4d",
      "verdict": "request_changes",
      "summary": "Close, but tighten it.",
      "artifacts": [{ "id": "topic", "path": "content/TOPIC.md", "digest": "<SHA-256 reviewed>" }],
      "threads": ["t1a2b3c4d"],
      "submittedAt": "2026-12-04T10:00:00.000Z"
    }
  ],
  "approvals": {
    "topic": { "digest": "<SHA-256 approved>", "inputs": { "research": "<SHA-256>" }, "approvedAt": "…", "reviewId": "r…" }
  },
  "reviewed": {
    "topic": { "digest": "<SHA-256 reviewed>", "at": "…", "reviewId": "r…" }
  },
  "gates": {
    "what-to-say": { "passedAt": "…", "reviewId": "r…" }
  },
  "answered": {
    "q1a2b3c4d": { "reviewId": "r…", "at": "…" }
  }
}
```

- `verdict` is `approve`, `request_changes` or `comment` (Comment only).
- `gates` lists each Review Point the user passed for the first time (see [review-points.md](review-points.md)). A passed Gate stays passed.
- `answered` lists the Review Requests the user's Reviews have answered.
- An Approval holds only while the Artifact's SHA-256 still equals its `digest`. Once the file changes, the Approval is Stale and the Artifact needs review again.
- Boring Video Studio records an Approval from a submitted Review with a `reviewId`. Choosing Use as is when importing an Article records an Approval with `source: "user-provided"` in place of a `reviewId`. Leave all approval fields to the app.
- The user's unsent Draft Comments are not in the Production folder. You see a Review only once it is submitted, as one message listing every Comment, the Verdict and the summary.

## Reviewed Versions

`review/versions/<SHA-256><extension>` keeps the content of each text Artifact as the user reviewed it, named by that version's SHA-256 (the `digest` under `reviewed`). Boring Video Studio writes each file once, when a Review is submitted, and shows the user what changed since it before the Artifact itself. Leave these files alone; read one to see the version the user's last Review was about.

## Review Requests

A Review Request is the agent's notice that Artifacts are ready for review. Raise one with the review helper, which writes `review/requests/<request-id>.json` (an id like `q1a2b3c4d`):

```json
{
  "id": "q1a2b3c4d",
  "artifacts": [{ "id": "topic", "path": "content/TOPIC.md", "digest": "<SHA-256 when raised>" }],
  "note": "What changed and what to look at",
  "createdAt": "2026-12-04T10:00:00.000Z"
}
```

It waits in the user's Inbox until each Artifact it names has been reviewed since it was raised. Boring Video Studio then records it under `answered`.

## The review helper

Run it from the Production folder with Node:

```bash
node <skill>/scripts/review.mjs threads [--json] [--artifact <id or path>] [--status open|resolved]
node <skill>/scripts/review.mjs reply <thread-id> "<reply>"
node <skill>/scripts/review.mjs gates [--json]
node <skill>/scripts/review.mjs request <artifact id or path>... [--note "<note>"]
node <skill>/scripts/review.mjs request --review-point <id> [--note "<note>"]
```

Use `-` as the reply to read it from standard input. Reply in the Thread when you act on a Comment, disagree with it, or need to ask something; revise the Artifact itself for any change the Comment asks for. Never edit Thread files by hand and never change their `status`. `gates` reports each Review Point as passed or closed, how each of its Artifacts stands (approved, Approval Stale, not approved) and which declared Artifacts are missing. There is no command to approve or resolve: only the user does that.
