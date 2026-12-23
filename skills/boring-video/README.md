# Boring Video skill set

This directory groups the coordinated Boring Video planning skills. Each child directory containing a `SKILL.md` remains an independently discoverable skill; the source grouping does not namespace or rename it.

`boring-video` is the entry point. `setup-boring-video-skills` validates the complete set and its HyperFrames dependency.

## Writing preferences

[`learn-writing-taste`](learn-writing-taste/SKILL.md) is an optional, user-invoked companion for learning from article and narration edits. Install it separately:

```bash
npx skills add sugarforever/boring-video-studio --skill learn-writing-taste
```

After reviewing a draft, invoke `$learn-writing-taste` in the chat containing your corrections. It proposes reusable rules with evidence, reasons when stated, and scopes such as language, article prose, or spoken narration. Approve all candidates or selected IDs to save them in `WRITING-TASTE.md` (or an existing authoritative profile) and add an `AGENTS.md` loading pointer.

The article and narration stages read the linked profile for future drafts. Source content and review files remain unchanged. Invoke `$learn-writing-taste prune` to review duplicates, conflicting scopes, and obsolete rules before approving maintenance changes.

## Platform upload pages

[`learn-publishing-ui`](learn-publishing-ui/SKILL.md) is an optional companion for the publication branch. Install it separately:

```bash
npx skills add sugarforever/boring-video-studio --skill learn-publishing-ui
```

When you ask the agent to fill a platform's upload page, the publication branch follows [Platform submission](boring-video/references/platform-submission.md): it builds `publishing/package.json`, loads that platform's learned note, fills the fields in batches, and stops at the review page without publishing. Afterwards it runs `learn-publishing-ui`, which proposes verified locators, corrections, and the run's browser-call count for `publishing-ui/<platform>.md`, and adds an `AGENTS.md` loading pointer once you approve.

The skill holds only the learning method. Page structures live in your local notes, so a platform redesign is corrected in the note during the next submission rather than in the skill. Notes store placeholders instead of account identifiers, and never record steps that publish. Invoke `$learn-publishing-ui prune` to merge duplicates and drop obsolete or fragile entries.
