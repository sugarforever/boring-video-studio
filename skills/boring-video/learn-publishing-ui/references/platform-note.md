# Platform note

## Proposed changes

| ID | Kind | Evidence | Entry | Verification | Destination |
| --- | --- | --- | --- | --- | --- |
| U01 | New / Correction / Obsolete | Session date, step, what happened (e.g. "label locator found the title field; structural path failed") | The entry as it would be written | Verified YYYY-MM-DD, or Unverified | Note section |

Follow with unresolved questions, skipped items with their classifications, and the submission-log row this run would append. Omit empty sections. Include the proposed `AGENTS.md` pointer diff when it changes. Invite approval by ID or all items.

## Note format

Create sections only for entries with evidence. Keep the note usable without the original conversation. All identifiers are placeholders.

````markdown
# <Platform> publishing UI

Learned by `learn-publishing-ui`. Entries describe the page as last verified; when an entry fails, fall back to live exploration and correct the entry after the submission.

Standing authorization: none. <!-- or: "The user allows saving verified entries without asking (YYYY-MM-DD)." -->

## Safety

- Do not click: <publish / post / submit / schedule controls, by label and locator>.
- Steps left to the user: <e.g. native file picker for the cover, two-factor prompts>.

## Entry

- URL: `https://<host>/<path-with-placeholders>`
- Path from the dashboard: <menu items or buttons, with locators>.
- Ready when: <element or state that shows the upload form is usable>.

## Fields

| ID | Purpose | Locator | Fallback | Fill method | Last verified |
| --- | --- | --- | --- | --- | --- |
| F01 | Title | role=textbox name="Title" | `[data-testid="title-input"]` (fragile) | script `fill-basic` | YYYY-MM-DD |

## Order and waits

1. <Step, and the condition to wait for before the next step.>

## Fill scripts

### fill-basic

Input: `package.platforms.<platform>` fields `title`, `description`, `tags`.

```js
// Sets field values only. Never clicks publish or submit controls.
```

## Files and dialogs

- Video: <how the file input is reached; whether a native picker appears>.
- Cover: <...>.
- Subtitles: <format accepted, where uploaded>.

## Platform rules

- <e.g. description may not contain external links; title limit N characters.>

## Known failures

- YYYY-MM-DD: <what failed> → <what worked instead>.

## Submission log

| Date | Browser calls | Recovery calls | Entries used | Entries corrected | Left to user |
| --- | --- | --- | --- | --- | --- |
| YYYY-MM-DD | 0 | 0 | F01, F02 | — | cover picker |
````

This is an illustrative format, not knowledge of any platform. Actual entries require evidence from a submission. Use stable IDs when updating a note so the submission log and corrections can refer to them.
