# Production

Making one video in the app with the Boring Video skill package on open-source
HyperFrames: from its Starting Point, through the user's Review Points, to a
delivered video. Distinct from Narration Recording and from plain chat.

## Language

**Mode**:
A top-level area of the app: Chat, Narration Recording, or Production.
_Avoid_: Workspace, Tab, App

**Production**:
The making of one video, from its Starting Point to delivery. Each Production
is one folder that holds all its facts and is the agent's working folder. New
ones go under the user's Productions folder; any existing folder can be opened
as a Production, including one an outside agent started.
_Avoid_: Project (that is the HyperFrames project a Production builds), Cut, Job, Session

**Starting Point**:
Where a Production begins: a Topic, an Article, or Existing Footage. It decides
which Artifacts the Production makes. Existing Footage is the former 剪辑仔
(video-cut).
_Avoid_: Route, Entry, Pipeline, Mode

**Preference**:
A choice the user has confirmed to reuse in every Production, such as a cover
ratio, Voice or Output Checklist. The current request beats it. The agent may
propose one from what it notices, but only the user's confirmation makes it a
Preference.
_Avoid_: Production default, Setting, Habit, Profile

**Brief**:
A Production's record of what was asked, the choices made at its start, and the
Preferences it adopted with where each came from.
_Avoid_: Spec, Requirements, Intake notes

## Artifacts and Review Points

**Artifact**:
A file the agent makes for a Production that the user can preview and comment
on. It is shown by its kind (text, composition, audio, video, image), never by
the step that made it, and has one current version, revised in place.
_Avoid_: Output, Deliverable, Document, File

**Review Point**:
One of the few places where the user's judgment holds the agent back: What to
Say, How It Sounds, Picture, and Whole Video. The skill package declares which
Artifacts belong to each. A Review Point's Artifacts come to the user together,
except that the Voiceover waits for the Narration's Approval, because recording
costs the user's time and Synthesis costs money. Before that Approval the agent
may only audition a Voice.
_Avoid_: Stage, Gate, Checkpoint, Milestone

**Intermediate Artifact**:
An Artifact that belongs to no Review Point, such as the Storyline or the
Storyboard. It never holds the agent back, but the user can open, comment on and
have it revised like any other.
_Avoid_: Draft, Working file, Internal artifact

**Stage**:
One step of the skill package that writes Artifacts. Stages are the agent's
concern; the user meets Review Points and Artifacts, not Stages.
_Avoid_: Step, Phase, Review Point

**Topic**:
The Artifact that settles what the video argues, from research.
_Avoid_: Idea, Subject, Thesis

**Article**:
The complete written argument that every later Artifact adapts. It is the
content master: later Artifacts may not add claims it does not make. When the
user brings their own, they choose at import: use it as is, and the import is its
Approval, or have the agent adapt it first, and it is reviewed like any other.
_Avoid_: Post, Draft, Script

**Storyline**:
The Article reorganized into the video's factual and narrative structure (the
beats).
_Avoid_: Beats, Outline, Storyboard

**Narration**:
The spoken text of the video, in speaking order.
_Avoid_: Script, Voiceover text, Copy

**Voiceover**:
The Narration as finished spoken audio with its subtitles, ready for the Video:
recorded by the user or synthesized. A recorded Voiceover is processed from the
user's Takes; the agent revises it, and only the user re-records.
_Avoid_: Recording, Narration audio, Take, Audio track

**Re-record Request**:
A Comment on the Voiceover asking for a passage to be spoken again. It becomes a
task for the user on that passage's Card, not work for the agent.
_Avoid_: Retake, Redo

**Scene**:
One visual unit of the video with its own narration excerpt, composition and
review. Scenes are reviewed one at a time, each playable in the app on its own
as well as in place in the Video. A Scene is not exported on its own.
_Avoid_: Shot, Frame, Slide, Segment

**Storyboard**:
Scenes turned into frames, shot moments, transitions and timing.
_Avoid_: Storyline, Shot list, Timeline

**Cut Plan**:
For Existing Footage: the reviewed sources and the extracts of original audio
chosen from them, the theme, and the Scenes with their Narration, planned before
anything is built. It belongs to What to Say, so nothing is built until it is
approved.
_Avoid_: Cut list, Edit decision list, Brief

**Video**:
The rendered film.
_Avoid_: Final cut, Render, Export, Output

**Publishing Material**:
An Artifact made for the Output Checklist: one per cover, per platform's copy,
per blog adaptation, plus the subtitles. Reviewed with the Whole Video; Delivery
may still go ahead without its Approval, noted in the Review Record.
_Avoid_: Assets, Extras, Publishing branch

## Feedback

**Comment**:
A note the user attaches to an Anchor in an Artifact.
_Avoid_: Annotation, Note, Remark, Feedback item

**Anchor**:
The exact place a Comment points at. In text: any run of words, lines or
paragraphs, remembered by its quoted words so it follows the text through
revisions. The rendered view and the source view share the same Anchors. In a
Scene or the Video: a moment or a span of time, optionally with a point or a
region of the picture.
_Avoid_: Selection, Position, Highlight

**Outdated**:
A Comment whose quoted words no longer appear in the current Artifact. It keeps
the words it was written against.
_Avoid_: Stale (that is an approval whose reviewed inputs changed), Orphaned, Lost

**Thread**:
A Comment and the replies under it, the agent's included. Only the user marks a
Thread Resolved.
_Avoid_: Conversation, Discussion, Issue

**Review Request**:
The agent's notice that an Artifact or a Change Set is ready for the user to
review.
_Avoid_: Submission, Hand-off, PR

**Inbox**:
Everything in a Production waiting on the user: Review Requests and tasks only
the user can do, such as Re-record Requests.
_Avoid_: Queue, To-do, Notifications

**Draft Comment**:
A Comment not yet sent: it waits in the user's pending Review.
_Avoid_: Pending note, Unsent comment

**Review**:
A batch of Comments the user submits together with one Verdict. One Review may
cover several Artifacts. A single Comment can also be sent on its own, outside
a Review.
_Avoid_: Feedback round, Batch, Pass

**Verdict**:
What a Review concludes: Approve, Request Changes, or Comment only.
_Avoid_: Decision, Result, Status

**Reviewed Version**:
The version of an Artifact the user last submitted a Review on. What changed
since it is shown first when the user returns.
_Avoid_: Base, Previous version, Last seen

**Gate**:
The rule that the agent moves past a Review Point for the first time only after
its Artifacts are approved. Intermediate Artifacts are not gated. Gates hold back
only first-time progress: any Artifact may be commented on and revised at any
time, for any reason, even after the Video is approved. Revising it makes the
approved Artifacts that depend on what changed Stale.
_Avoid_: Checkpoint, Milestone, Blocker

**Revision**:
A new current version of an Artifact, made by the agent in answer to Comments.
Only the agent revises Artifacts; the user comments and decides.
_Avoid_: Edit, Change, Patch, Suggestion

**Change Set**:
One revision intent carried through every Artifact it affects: the upstream
Revision plus the downstream Artifacts the agent updated because of it,
reviewed together in one Review. The user may limit it to the upstream Artifact
alone. Steps only the user can do, like Re-record Requests, come to the user
first.
_Avoid_: Delivery Package, Patch, Batch, Cascade

**Approval**:
The user's Approve for an Artifact, bound to exactly what they reviewed. It
becomes Stale when any reviewed input changes.
_Avoid_: Sign-off, Acceptance, LGTM

## Delivery

**Export**:
Saving one Artifact on its own, in a form that works outside the app: text as
Markdown (the Cut Plan as its narration script and cut list), the Voiceover as
audio with its subtitles, the Video as MP4 with its subtitles, an image as
itself. Scenes are not exported.
_Avoid_: Delivery, Download, Render

**Delivery**:
Handing over a Production's finished outputs as one Delivery Package. Allowed
with Artifacts not yet approved or Stale once the user confirms; the Review
Record states which.
_Avoid_: Export (that is saving one Artifact on its own), Publish, Release, Ship

**Delivery Package**:
The folder, and its zip, that a Delivery produces: what the Output Checklist
names, plus the Review Record.
_Avoid_: Bundle, Archive, Release

**Output Checklist**:
The outputs a Production must deliver, such as the Video, subtitles, Article,
Narration, cover and platform copy. Starts from the system's default list.
_Avoid_: Deliverables, Publishing targets, Manifest

**Review Record**:
Which version of each Artifact was approved, when, and which were delivered
without Approval.
_Avoid_: Audit log, Changelog, Sign-off sheet
