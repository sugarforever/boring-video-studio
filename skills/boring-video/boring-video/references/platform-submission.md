# Platform submission

How the publication branch fills a requested platform's upload page. The work stops at the platform's review or submit page; the user publishes.

## 1. Build the publishing package

Before opening any platform, write `publishing/package.json` from the approved publishing outputs recorded in `PUBLISHING.md`:

```json
{
  "video": { "revision": "<delivered revision>", "files": { "clean": "renders/<file>.mp4", "subtitled": "renders/<file>.mp4" } },
  "subtitles": { "srt": "<path>.srt", "language": "zh-Hans" },
  "platforms": {
    "<platform>": {
      "video": "clean",
      "title": "...",
      "description": "...",
      "tags": ["..."],
      "chapters": [{ "start": "00:00", "title": "..." }],
      "cover": "covers/<file>.jpg",
      "subtitles": true,
      "options": {}
    }
  }
}
```

Paths are relative to the project. Values come only from the approved materials; `options` holds platform settings the user requested, such as monetization or end screens. Record the package path and digest in `PUBLISHING.md`.

## 2. Load the platform note

Read `publishing-ui/<platform>.md` when the project's `AGENTS.md` points to it or the file exists. Use its safety section, entry path, field locators, order and waits, and fill scripts. Without a note, explore the page live and follow the same safety rules.

## 3. Fill

1. Reach the upload form by the recorded entry path and wait for its ready condition.
2. Handle file inputs and native dialogs as the note records; hand steps the browser tools cannot perform to the user and wait.
3. Run the recorded fill scripts with values from the package, batching fields rather than acting on them one at a time.
4. Take one screenshot or page read to verify that every package field landed, and that platform rules hold (for example, no links where links are disallowed).
5. When a recorded locator or script fails, finish that step by live exploration. Note what failed and what worked; do not stop the submission to edit the note.

Never click, submit, or schedule a publish, post, or final submit control. Stop at the review page and tell the user which fields were set, which steps are left to them, and where the page is.

## 4. Learn

After each platform stops at its review page, or fails partway, run `learn-publishing-ui` for that platform if it is installed. It records verified locators, corrections, and this run's browser-call count in the platform note. Without that skill, report the failed and recovered steps in `PUBLISHING.md` instead.

## Done

Each requested platform is at its review page with the package's fields set and verified, or its remaining steps are reported; no publish, post, or final submit control was clicked; and each platform's note has been updated or its proposed update presented.
