# Platform note

Illustrative format; entries come only from real submissions. Keep stable IDs so corrections can refer to them.

````markdown
# <Platform> publishing UI

## Do not click

- <publish / post / submit / schedule controls>

## Entry

- URL: `https://<host>/<path-with-placeholders>`
- Ready when: <element showing the form is usable>

## Fields

| ID | Purpose | Locator | Fallback | Verified |
| --- | --- | --- | --- | --- |
| F01 | Title | role=textbox name="Title" | `[data-testid="title"]` (fragile) | YYYY-MM-DD |

## Order and waits

1. <step> - wait for <condition>

## Fill scripts

```js
// fill-basic: sets title, description, tags from package.platforms.<platform>
```

## Files, dialogs, rules

- <how video / cover / subtitles are uploaded; what is left to the user>
- <platform rules: limits, disallowed links>

## Submission log

| Date | Browser calls | Recovery calls | Notes |
| --- | --- | --- | --- |
````
