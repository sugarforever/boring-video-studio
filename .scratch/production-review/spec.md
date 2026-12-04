# Spec: Production mode with GitHub-style review

Status: ready-for-agent

Vocabulary: `docs/contexts/production/GLOSSARY.md` (Production, Starting Point,
Artifact, Review Point, Intermediate Artifact, Comment, Anchor, Thread, Review,
Verdict, Gate, Revision, Change Set, Approval, Stale, Outdated, Delivery,
Export, Preference …). How Production relates to Narration Recording:
`GLOSSARY-MAP.md`. Decisions: `docs/adr/0002-review-state-lives-in-production-files.md`,
`docs/adr/0003-hyperframes-plays-our-review-surface-wraps.md`,
`docs/adr/0004-app-knows-artifact-kinds-not-stages.md`.

## Problem Statement

I make videos with my Boring Video skill package on HyperFrames. Each step
produces something I need to judge: the Topic, the Article, the Storyline, the
Scenes, the finished Video. Today I can only judge them by opening files and
typing feedback into a chat. I cannot point at the exact words I object to, I
cannot collect several notes and send them as one considered review, I cannot
see what changed since I last looked, and nothing records what I approved. When
I change my mind about something upstream after the Video is done, I have no way
to see everything that change affects and review it together. At the end I
assemble the deliverables by hand.

The 剪辑仔 mode proved the idea for one Starting Point, but it has its own
screens, its own preview runtime that can drift from real renders, and review
state written by the skill itself.

## Solution

One Production mode in the desktop app, for any Starting Point: a Topic, an
Article, or Existing Footage. A Production is one folder that holds all its
facts and is the agent's working folder. The agent runs the Boring Video skills
in it; the app shows every Artifact by its kind and lets me review it the way I
review a pull request on GitHub.

- Text Artifacts are shown rendered and as source. I select any words, lines or
  paragraphs and comment on them. Comments become Threads the agent answers.
- Scenes and the Video play in HyperFrames' official player. I comment on a
  moment or span, optionally on a point or region of the picture. Each Scene
  plays on its own as well as in place in the Video.
- I can send one Comment on its own, or collect Draft Comments into a Review
  with one Verdict: Approve, Request Changes, or Comment only.
- The agent stops at four Review Points (What to Say, How It Sounds, Picture,
  Whole Video) until I approve what belongs to each. It never stops at
  Intermediate Artifacts such as the Storyline or Storyboard, though I can open
  and comment on them.
- I can revise anything at any time, even after the Video is approved. The agent
  carries the change through everything it affects as a Change Set that I
  review at once; approvals that depended on the old version become Stale.
- When I come back to an Artifact I first see what changed since my Reviewed
  Version.
- I record the Voiceover myself through Narration Recording, one Card per
  Narration paragraph, and the agent processes it.
- At the end I hand over a Delivery Package: a folder and its zip with what my
  Output Checklist names and a Review Record of what was approved.

Review state is stored as files in the Production folder, so the same
Production can be continued in Codex or Claude Code with all its feedback
visible.

## User Stories

### Productions and Starting Points

1. As a video maker, I want a Production mode beside Chat and Narration Recording, so that making a video has its own focused workspace.
2. As a video maker, I want to start a Production from a Topic, so that the agent researches and settles the argument for me to review.
3. As a video maker, I want to start a Production from my own Article, so that the video adapts writing I already finished.
4. As a video maker importing an Article, I want to choose between using it as is and having the agent adapt it first, so that I neither re-approve my own writing nor lose the chance to have it reshaped for video.
5. As a video maker who uses an Article as is, I want the import to count as its Approval, recorded as provided by me, so that the agent moves straight on to the Narration.
6. As a video maker, I want to start a Production from Existing Footage, so that the former 剪辑仔 work lives in the same mode and review model.
7. As a video maker, I want each new Production created as a readable folder under my Productions folder, named by date and title, so that I can find, copy and back it up.
8. As a video maker, I want to change where my Productions folder is, so that Productions live where I keep my work.
9. As a video maker, I want to open any existing folder as a Production, so that I can review work an outside agent started.
10. As a video maker, I want a list of my Productions with their current Review Point and anything waiting on me, so that I can pick up where I left off.
11. As a video maker, I want the Production's Brief recorded in its folder, so that what I asked for and the choices made at the start are never lost.
12. As a video maker, I want the agent's working folder to be the Production folder, so that everything it writes belongs to that Production.
13. As a video maker opening a folder in a new session, I want the agent to recover progress from the files, so that I do not depend on an old conversation.

### Artifacts

14. As a video maker, I want to see every Artifact of a Production grouped by Review Point, with Intermediate Artifacts shown separately, so that I know what needs my judgment and what is the agent's working material.
15. As a video maker, I want each Artifact shown by its kind (text, composition, audio, video, image, or a structured record such as the Cut Plan), so that the viewer fits the content.
16. As a video maker, I want each Artifact to show whether it is waiting for review, approved, Stale, or being revised, so that I see its state at a glance.
17. As a video maker, I want Artifacts to appear as the agent writes them, without reloading, so that I can follow the work.
18. As a video maker, I want Artifacts that a newer skill package declares to appear without an app update, so that the skills can grow on their own.
19. As a video maker, I want to export a text Artifact as Markdown, so that I can use it elsewhere.
20. As a video maker, I want to export the Cut Plan as its narration script and cut list in Markdown, so that I can read or share the plan outside the app.
21. As a video maker, I want to export the Voiceover as audio with its subtitles, the Video as MP4 with its subtitles, and an image as itself, so that each works on its own.

### Commenting on text

22. As a reviewer, I want a text Artifact rendered as formatted Markdown, so that I read it as the audience would.
23. As a reviewer, I want to switch to the source view, so that I can comment on exact Markdown when formatting matters.
24. As a reviewer, I want to select any run of words, lines or paragraphs and comment on it, so that I can be as precise as on a GitHub pull request.
25. As a reviewer, I want my selection highlighted with its Comment in the margin, so that I see what each Comment refers to.
26. As a reviewer, I want a Comment made in the rendered view to appear at the same words in the source view, and the reverse, so that the two views never disagree.
27. As a reviewer, I want a Comment to stay on its words after the agent revises other parts of the Artifact, so that my feedback follows the text.
28. As a reviewer, I want a Comment whose words were removed or rewritten to be marked Outdated and still show the words it was written against, so that I can tell whether the revision answered it.
29. As a reviewer, I want overlapping Comments to stay distinguishable, so that two notes on nearby words do not merge.
30. As a reviewer, I want to comment on the Artifact as a whole, without an Anchor, so that I can give general feedback.

### Threads

31. As a reviewer, I want each Comment to start a Thread, so that the agent's answer stays next to my note.
32. As a reviewer, I want the agent to reply in the Thread, including when it disagrees or asks a question, so that discussion about a passage stays at that passage.
33. As a reviewer, I want to reply in a Thread, so that I can clarify or push back.
34. As a reviewer, I want only me to mark a Thread Resolved, so that the agent cannot close my feedback on its own.
35. As a reviewer, I want to reopen a Resolved Thread, so that I can raise a point again.
36. As a reviewer, I want to filter Threads by open, resolved and Outdated, so that I can focus on what is unsettled.

### Reviews and sending feedback

37. As a reviewer, I want to send a single Comment to the agent immediately, so that small fixes do not wait for a full review.
38. As a reviewer, I want to add Comments as Draft Comments to a pending Review instead, so that I can read the whole Artifact before the agent starts working.
39. As a reviewer, I want Draft Comments kept if I close the app, so that a long review is not lost.
40. As a reviewer, I want my pending Review to cover several Artifacts, so that I can review a whole Review Point in one pass.
41. As a reviewer, I want to submit a Review with one Verdict (Approve, Request Changes, or Comment only) and an optional summary, so that the agent knows both my notes and my overall judgment.
42. As a reviewer, I want to discard Draft Comments, so that I can change my mind before sending.
43. As a reviewer, I want feedback I send while the agent is working to wait in a queue, so that I never have to time my feedback.
44. As a reviewer, I want a Stop button that halts the agent's current work, so that I can intervene when it goes the wrong way.
45. As a reviewer, I want each submitted Review recorded in the Production folder, so that the agent, outside agents and I see the same history.

### Review Points and Gates

46. As a video maker, I want the agent to stop for my review the first time it reaches each Review Point, so that it does not build on work I have not accepted.
47. As a video maker, I want the agent to continue only after every Artifact of that Review Point is approved, so that one approval does not wave through the rest.
48. As a video maker, I want the Artifacts of a Review Point to come to me together, so that I judge them as a set.
49. As a video maker, I want a recorded Voiceover to wait until the Narration is approved, so that I never spend time recording words that will change.
50. As a video maker, I want Intermediate Artifacts never to hold the agent back, so that my attention goes to the four Review Points.
51. As a video maker, I want only my explicit Approve to count as Approval, so that the agent cannot approve its own work.
52. As a video maker starting from Existing Footage, I want the Cut Plan to belong to What to Say and be approved before anything is built, so that choosing the wrong extracts is caught early.

### Coming back after a Revision

53. As a reviewer, I want a Review Request in my Inbox when the agent finishes a Revision, so that I know it is my turn.
54. As a reviewer, I want to see what changed since my Reviewed Version first, as a diff, so that I do not reread everything.
55. As a reviewer, I want to see which of my Threads the Revision addressed, so that I can resolve them quickly.
56. As a reviewer, I want an Inbox listing every Review Request and every task only I can do, such as Re-record Requests, so that nothing waiting on me is missed.

### Picture

57. As a reviewer, I want Scenes and the Video played by HyperFrames' official player, so that what I review matches what renders.
58. As a reviewer, I want to play each Scene on its own, so that I can judge it in isolation.
59. As a reviewer, I want to play a Scene in place in the Video, so that I can judge it in context.
60. As a reviewer, I want play, pause, scrubbing and frame stepping, so that I can find the exact frame I mean.
61. As a reviewer, I want to comment on a moment or a span of time, so that timing feedback is exact.
62. As a reviewer, I want to add a point or a region of the picture to a timed Comment, so that I can show what on screen I mean.
63. As a reviewer, I want Scenes reviewed one at a time, so that each gets its own Approval.
64. As a reviewer, I want to see a Scene's Narration excerpt beside it, so that I judge picture and words together.

### Revising anytime and Change Sets

65. As a video maker, I want to comment on and have any Artifact revised at any time, even after the Video is approved, so that a late idea is never blocked.
66. As a video maker, I want approved Artifacts that depend on a revised one to become Stale, and unrelated ones to stay approved, so that I re-review only what the change touched.
67. As a video maker, I want a late upstream Revision carried through every affected Artifact as one Change Set, so that I review the whole consequence at once.
68. As a video maker, I want to limit a Change Set to the upstream Artifact alone, so that I can look at the change before the agent spends time downstream.
69. As a video maker, I want steps only I can do, such as re-recording, to come to me first within a Change Set, so that the agent is not blocked waiting for me later.

### How It Sounds

70. As a narrator, I want the approved Narration opened in Narration Recording with one Card per paragraph, each tied to its Scene, so that recording follows the video's structure.
71. As a narrator, I want the agent to process my Selections into the Voiceover with subtitles, so that I do not edit audio myself.
72. As a reviewer, I want to comment on a moment or span of the Voiceover, so that I can point at a bad breath or a mispronunciation.
73. As a reviewer, I want a Comment asking for a passage to be spoken again to become a Re-record Request on that passage's Card, so that the agent does not try to fix what only I can redo.
74. As a video maker, I want a synthesized Voiceover as an alternative to recording, so that I can make a video without recording myself.

### Delivery

75. As a video maker, I want an Output Checklist that starts from the system's default list, so that I do not set up deliverables every time.
76. As a video maker, I want Publishing Materials (each cover, each platform's copy, each blog adaptation, plus the subtitles) reviewed with the Whole Video, so that they match the cut I approved.
77. As a video maker, I want to create a Delivery Package, a folder and its zip, with what my Output Checklist names plus a Review Record, so that I hand over one complete thing.
78. As a video maker, I want to deliver even with Artifacts not yet approved or Stale after I confirm, with the Review Record saying which, so that a deadline never traps me.
79. As a video maker, I want the Review Record to say which version of each Artifact was approved and when, so that I can prove what I signed off.

### Preferences

80. As a video maker, I want to confirm choices such as cover ratio, voice or Output Checklist as Preferences reused in every Production, so that I do not repeat myself.
81. As a video maker, I want the agent to propose a Preference from what it notices, but only my confirmation to make it one, so that I stay in control of my defaults.
82. As a video maker, I want my current request to beat a Preference, so that one-off needs do not require changing settings.
83. As a video maker, I want the Brief to list which Preferences a Production adopted, so that I know why it made a choice.

### Outside agents

84. As a video maker, I want all Comments, Threads, Reviews and Approvals stored as readable files in the Production folder, so that Codex or Claude Code can continue the Production with all its feedback visible.
85. As an outside agent, I want a documented file format and a helper to read the Gate state and reply in Threads, so that I follow the same rules as the in-app agent.

## Implementation Decisions

### Delivery order

The work ships in six steps, each usable on its own. This spec covers all six;
tickets are cut for step 1 first.

1. **Review skeleton and text review.** Production mode, Productions folder,
   Starting Points Topic and Article, the skill package's Artifact declaration,
   the review file format, the text viewer (rendered and source) with Comments,
   Threads, Draft Comments, Reviews, Verdicts, Gates, changes since the Reviewed
   Version, the Inbox, the chat panel, Article import choice, Markdown Export.
2. **Picture review.** Official HyperFrames player, isolated and in-place Scene
   playback, time and region Anchors, Video playback.
3. **Change Sets and Stale propagation.**
4. **Voiceover.** Narration Recording Cards per Narration paragraph,
   record-narration processing, Re-record Requests, synthesized alternative.
5. **Delivery.** Output Checklist, Publishing Materials, Delivery Package,
   Review Record, Preferences.
6. **Existing Footage.** 剪辑仔 merged into the Production mode with the generic
   Artifact viewers; its custom preview runtime and its skill-written scene
   approval removed.

### Modules

- **Production store.** Creates a Production folder under the Productions root
  (a setting, default `~/Movies/Boring Video/`), opens any existing folder,
  lists Productions, and records the Brief. One folder is one Production; the
  folder is the agent's working directory (the runtime's execution environment
  is created with the folder as its `cwd`). The agent's conversation history
  stays in the app's data directory; every fact about the Production lives in
  the folder. The app may keep a rebuildable index of Productions.
- **Artifact declaration (skill package side).** A machine-readable
  declaration shipped with the Boring Video skill package lists, for each
  Starting Point, the Artifact files the skills write (path or path pattern),
  each one's kind, its declared inputs (the Artifacts it depends on), and the
  Review Point it belongs to, or none for an Intermediate Artifact. Proposed
  membership:
  - What to Say: Topic, Article, Narration (Topic and Article Starting Points);
    Cut Plan (Existing Footage).
  - How It Sounds: Voiceover (and, for Existing Footage, the joins between
    narration and original audio).
  - Picture: each Scene.
  - Whole Video: the Video and the Publishing Materials.
  - Intermediate: Storyline, Storyboard, and any other working file.
  The app reads the declaration from the bundled skills; it never hard-codes
  Stages (ADR 0004).
- **Artifact catalog.** Matches the Production folder against the declaration,
  watches the folder for changes, and reports each Artifact with its kind,
  current version digest, Review Point, and review state derived from the
  review manifest.
- **Review store.** Reads and writes the review files in the Production folder
  (ADR 0002). It is the only writer of Approval in the app. Proposed layout,
  under a `review/` folder in the Production:
  - One Thread file per Thread: Markdown with frontmatter holding the Artifact
    path, the Anchor, open or resolved, and the version digest it was written
    against; the body holds the Comments in order with author (user or agent)
    and time. Markdown keeps it readable for outside agents.
  - One review manifest (JSON): submitted Reviews (Verdict, summary, the
    Threads they carried, time), Approvals (Artifact, the digest of the
    Artifact and of each declared input at the time of Approval), the Reviewed
    Version digest per Artifact, open Review Requests, and Re-record Requests.
  - The user's pending Review (Draft Comments) is kept apart from submitted
    Threads, so the agent never acts on unsent feedback.
- **Anchors.** A text Anchor stores the quoted words plus a short prefix and
  suffix of surrounding text (in the manner of a text-quote selector), resolved
  against the Markdown source. The rendered view maps a selection back to source
  positions, so both views share one Anchor. When the quoted words cannot be
  found in the current version, the Thread is Outdated and keeps its quote. A
  media Anchor stores a moment or a span in seconds plus an optional point or
  normalized region of the frame (step 2).
- **Gate.** A Review Point is passed for the first time when every Artifact of
  it has a current Approval. The in-app agent is told the Gate state with every
  Review and Review Request; the skills check it before writing the first
  Artifact past a Review Point. Gates never block Revisions.
- **Approval and Stale.** Approval binds to the digests of the Artifact and its
  declared inputs. When any of them changes, the Approval is Stale (computed,
  never written by the agent). Step 1 computes Stale for the Artifact's own
  content; propagation through declared inputs and Change Sets is step 3.
- **Review helper (skill package side).** A small Node script in the skill
  package (Node is bundled with the app; no Python) that outside agents and the
  in-app agent use to read the Gate state, list open Threads for an Artifact,
  reply in a Thread, and raise a Review Request. Both the app and the helper
  follow one documented file format.
- **Agent bridge.** Sending a single Comment or submitting a Review enqueues one
  message in the Production's conversation through the existing durable message
  queue, so feedback sent while the agent works waits its turn and the existing
  Stop applies. The message names the Artifacts, quotes each Comment with its
  Anchor text, states the Verdict and points to the Thread files. Agent replies
  and Review Requests come back as file changes that the catalog picks up.
- **Text viewer.** Rendered Markdown and source views of one text Artifact,
  margin Threads, selection-to-Comment, Outdated markers, and a diff from the
  Reviewed Version. The review surface is our own Svelte code.
- **Composition and media viewers (step 2).** HyperFrames' official runtime and
  player inside our review surface (ADR 0003). A Scene plays on its own using
  HyperFrames' open-source sub-composition builder, used as a dependency rather
  than a fork; gaps go upstream. The exact package is chosen at implementation
  after checking standalone use and the sandbox.
- **Inbox.** Derived from the review manifest: open Review Requests, and tasks
  only the user can do.
- **Mode registry.** The existing mode registry gains Production; 剪辑仔 stays
  as its own mode until step 6.

### Skill package changes

- The skills stop writing their own approval fields (`status: approved` and
  `approved_digest` in Artifact frontmatter, the scene review statuses in the
  project manifest, and video-cut's scene `approved` status in
  `cut-project.json`). Review state they need is read through the review helper
  (ADR 0002). Video-cut's change happens in step 6.
- The skills' review instructions (`markdown-review.md`, `scene-review.md` and
  the like) are rewritten around Review Points, Threads and the review helper.
- The Article reference supports the import choice (use as is, or adapt).

### Interaction rules

- Only the agent revises Artifacts; the user comments and decides. This
  supersedes the "直接改文" (edit text directly) proposal in
  the review UX prototype (`app/src/lib/prototypes/REVIEW-UX.md`, removed in
  `.scratch/modular-refactor` ticket 04; see git history).
- Feedback sent while the agent is working is queued; a Stop button is always
  available.
- Delivery with unapproved or Stale Artifacts needs the user's confirmation and
  is stated in the Review Record.

## Testing Decisions

- Good tests exercise external behaviour only: what the HTTP API returns, which
  files appear in the Production folder and what they say, and which messages
  reach the agent. They never assert on internal module structure, anchoring
  algorithms or Stale computation directly.
- **Seam 1 (primary): the Production HTTP API**, called through its route
  handlers, with a real temporary Production folder and the agent faked at the
  runtime edge (create conversation, submit message; messages are recorded).
  Prior art: `cut-sessions.spec.ts` (route handlers, faked runtime, real
  folder), `skills-http.spec.ts`, `message-queue.spec.ts` for queue and Stop
  behaviour. It covers creating and opening Productions, listing Artifacts from
  the declaration, Comments, replies, Draft Comments, Reviews with each Verdict,
  single-Comment sending, Gates, Outdated Threads after the agent rewrites text,
  Stale Approvals, the Inbox, and that the review files can be read by the
  review helper as an outside agent would.
- **Seam 2: browser smoke** via the existing Playwright smoke script, only for
  what needs a browser: selecting words in the rendered Article and commenting,
  the same Thread appearing at the same words in the source view, and batching
  Draft Comments into one submitted Review.
- The review helper and the Artifact declaration are covered through Seam 1
  (the app and the helper must agree on the files). Skill-side Python tests stay
  as they are.

## Out of Scope

- The user editing Artifacts directly (the agent revises; see Interaction rules).
- Exporting a Scene on its own; Scenes are reviewed in the app only.
- Word or PDF export, and exporting with Comments; text exports are Markdown
  for now.
- Preferences narrower than global (per series or per Production).
- Multi-user review, sharing or hosted collaboration.
- HyperFrames' editor components, or forking HyperFrames.
- Making packaged builds find host tools (ffmpeg, Python, npx) on their own;
  deferred separately.

## Further Notes

- PR #48 (剪辑仔) is merged into main as the base; step 6 migrates it. Its
  custom preview runtime is replaced in step 2 (ADR 0003).
- The root `GLOSSARY.md` remains the Narration Recording glossary; Production
  vocabulary lives in `docs/contexts/production/GLOSSARY.md`.
- HyperFrames cannot render a `<template>` Scene on its own with
  `render --composition`; isolated Scene playback uses the sub-composition
  builder instead.
