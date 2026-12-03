# `cut-project.json` contract

`cut-project.json` is the machine-readable record of a cut. It sits at the root of the cut's project folder, next to `BRIEF.md` and the HyperFrames `index.html`. Boring Video Studio's 剪辑仔 mode reads it to show the theme, each scene and each export natively. Other tools can read it too.

## One home for every fact

Consistency comes from never writing a fact twice:

| Fact | Its home | Other copies |
| --- | --- | --- |
| Theme, sources, scene list, narration, extracts, visuals, voiceover, status, exports | `cut-project.json` | `NARRATION.md` and `CUTLIST.md`, rendered from it |
| Scene and composition timing | `index.html` hosts (`data-start`, `data-duration`) | Copied into the record by `sync`; `check` compares them |
| Request, decisions and reasons, research, source context | `BRIEF.md` | None: it does not restate the record |
| What the user approved | The app's review records | Bound to a fingerprint of the scene, including its scene file and voiceover |

Keep the record current. Update it whenever a stage changes the theme, the scene list, a scene's timing or status, or the exports, then render the views. A record that disagrees with the project, or a view that disagrees with the record, is a defect that `check` and the app report.

Use the helper instead of hand-editing timing:

```bash
python3 <skill>/scripts/cut_project.py init <project> --title "…" [--width 1920 --height 1080 --fps 30]
python3 <skill>/scripts/cut_project.py sync <project>    # copy scene timing from index.html hosts, then render
python3 <skill>/scripts/cut_project.py render <project>  # write NARRATION.md and CUTLIST.md from the record
python3 <skill>/scripts/cut_project.py check <project>   # same checks the app runs; exit 1 on errors
```

## Shape

```jsonc
{
  "schema": "boring-video/cut-project@1",
  "title": "How the new scheduler works",
  "stage": "build",                // intake | sources | plan | build | review | export | delivered
  "updatedAt": "2026-12-02T10:00:00Z",
  "format": { "width": 1920, "height": 1080, "fps": 30 },
  "theme": {
    "summary": "One sentence: what the viewer will understand.",
    "audience": "Who it is for",
    "angle": "The through-line that orders the cut",
    "look": "The visual world in words",
    "palette": [{ "name": "ground", "hex": "#101014" }, { "name": "accent", "hex": "#f2c94c" }],
    "typography": [{ "role": "display", "family": "Outfit", "weight": 700, "sample": "Scheduler" }],
    "styleFrames": ["renders/style-frame.png"],
    "continuity": "What carries through every scene"
  },
  "sources": [
    { "id": "talk", "label": "Keynote recording", "location": "/Users/me/Movies/keynote.mp4",
      "durationSeconds": 3120.4, "captions": "YouTube auto captions, en" }
  ],
  "composition": { "entry": "index.html", "durationSeconds": 94.5 },
  "scenes": [
    {
      "id": "s01",
      "title": "The problem",
      "purpose": "Why the old scheduler stalls",
      "startSeconds": 0,
      "durationSeconds": 12.5,
      "narration": "Recordable narration for this segment.",
      "extracts": [
        { "sourceId": "talk", "inSeconds": 812.2, "outSeconds": 819.9,
          "says": "Exact words heard", "why": "Why the viewer should hear the speaker" }
      ],
      "visuals": "What is on screen and what is highlighted",
      "status": "built",            // planned | built | revising | approved
      "proofs": ["renders/s01-hero.png"],
      "voiceover": { "path": "audio/s01.wav", "durationSeconds": 11.8 },
      "notes": "Open review notes, in cut time"
    }
  ],
  "exports": [
    { "path": "renders/cut-v1.mp4", "label": "Review cut v1", "kind": "review",
      "createdAt": "2026-12-02T11:00:00Z", "durationSeconds": 94.5,
      "width": 1920, "height": 1080, "fps": 30 }
  ]
}
```

## Rules

- **Paths** inside the project (`entry`, `proofs`, `styleFrames`, export `path`) are relative to the project folder: no leading `/`, no `..`. A source `location` may also be an absolute local path or an `https://` URL, because original footage often lives elsewhere.
- **Theme** is the identity of the whole cut: argument and audience, look, palette (6-digit hex), type and style frames. Fill `summary` at intake; fill the visual fields when the look is chosen. The app renders the palette and type natively. Every palette hex and typeface family must appear in the composition's HTML or CSS (entry and scene files); `check` warns about any that do not.
- **Scenes** are listed in cut order. A scene's `id` equals the `data-composition-id` of its host in `index.html` once it is built, and `startSeconds` / `durationSeconds` equal that host's `data-start` / `data-duration`. Run `sync` after every timing change instead of copying numbers by hand. Planned scenes without a host may omit timing.
- **Extracts** are original-audio candidates. `sourceId` names an entry in `sources`; `inSeconds` / `outSeconds` are source time. Keep source time, clip time and cut time apart as described in [sync repairs](../SYNC-REPAIRS.md).
- **Status** is the editor's view: `planned` (in the cut plan), `built` (playable in `index.html`), `revising` (a requested change is in progress), `approved` (the user approved this version). Set `approved` only after the user approves that scene. When an approved scene changes, set it back to `built` so it is reviewed again. The app also keeps its own record of each approval and marks it stale when the scene changes.
- **Voiceover** is a scene's recorded narration: a file inside the project and its duration measured from that file (`ffprobe`, or the recorder's output). For WAV files `check` measures the file and reports a declared duration more than 0.05 s off. A voiceover longer than its scene is a warning.
- **Exports** list every rendered file that exists, newest last. Add an entry only after the file passes the export checks in `SKILL.md`; keep earlier exports listed so versions stay identifiable.
- **Stage** is the first incomplete stage of the workflow in `SKILL.md`.

## Views

`render` writes two Markdown views. `check` renders them in memory and reports a view that is missing (once the record has scenes) or differs from what the record renders, so a hand edit is caught. The app renders the same bytes, so keep this format and the two implementations (`scripts/cut_project.py`, the app's `server/cut/views.ts`) in step:

- Both start with the line `` <!-- Generated from cut-project.json by `cut_project.py render`. Edit cut-project.json, not this file. --> ``, a blank line and `# Narration: <title>` or `# Cut list: <title>`. With no scenes, a blank line and `_No scenes planned yet._` follow.
- Each scene adds a blank line, `## <id> · <title>` and a blank line.
- `NARRATION.md` then has the scene's `narration`, or `_No narration._`.
- `CUTLIST.md` then has, in this order and only when present: `- Purpose: …`, `- Cut time: <start>–<end> (<length>)`, `- Visuals: …`, `- Voiceover: <path> (<length>)`, and `- Original audio:` followed by `  - <label> [<sourceId>] <in>–<out> "<says>" — <why>` (a source without a label prints `[<sourceId>]` alone; `says` and `why` only when present). A scene with none of these gets `_Nothing planned yet._`.
- Times round to the tenth (`floor(seconds × 10 + 0.5)`): `m:ss.t`, or `h:mm:ss.t` from an hour; lengths read `6.0 s`. Text fields print as written. Files end with one newline.

## Previews in the app

The app plays `composition.entry` with its own preview runtime. It mounts each `data-composition-src` scene, shows each `.clip` over `[start, start + duration)` and seeks every registered `window.__timelines` entry to the playhead, so a project that passes `npx hyperframes check` plays without HyperFrames Studio. Keep everything a function of timeline time. The preview blocks network access: GSAP from a CDN is served locally, and other remote fonts, images or scripts do not load, so keep assets in `assets/`.
