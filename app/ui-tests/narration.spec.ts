import { test, expect } from "./harness";

test("Narration: import, edit, reorder, split and reopen Cards; record, retake, select and export", async ({ page, studio }) => {
  // Narration recorder: import a Script, edit and reorder Cards, read Card by
  // Card, then reopen the RecordingSession and find the changes persisted.
  await page.goto(`${studio.origin}/record`);
  await expect(page.getByRole("heading", { name: "Narration recorder", exact: true })).toBeVisible();
  await page.getByLabel("Title", { exact: true }).fill("Smoke script");
  await page.getByLabel("Script", { exact: true }).fill("First card.\n\nSecond card.\n\nThird card.");
  await page.getByRole("button", { name: "Import script", exact: true }).click();
  await expect(page.getByText("Card 1 of 3", { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="Current card"]')).toContainText("First card.");
  await expect(page.locator('[aria-label="Next card"]')).toContainText("Next up: Second card.");
  await page.getByRole("button", { name: "Next card", exact: true }).click();
  await expect(page.getByText("Card 2 of 3", { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="Current card"]')).toContainText("Second card.");
  await page.getByLabel("Edit current card", { exact: true }).fill("Second card, edited.");
  await page.getByRole("button", { name: "Save card", exact: true }).click();
  await expect(page.locator('[aria-label="Current card"]')).toContainText("Second card, edited.");
  await page.getByRole("button", { name: "Move card up", exact: true }).click();
  await expect(page.getByText("Card 1 of 3", { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="Current card"]')).toContainText("Second card, edited.");
  // Split the current Card at the caret; the first part keeps the reading position.
  const edit = page.getByLabel("Edit current card", { exact: true });
  await edit.evaluate((el, pos) => { el.focus(); el.setSelectionRange(pos, pos); }, "Second".length);
  await page.getByRole("button", { name: "Split at cursor", exact: true }).click();
  await expect(page.getByText("Card 1 of 4", { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="Current card"]')).toContainText("Second");
  await expect(page.locator('[aria-label="Next card"]')).toContainText("Next up: card, edited.");
  await page.screenshot({ path: "test-results/mvp-narration.png" });

  // Reopen: a fresh load restores the Cards and their reordered, split sequence.
  await page.goto(`${studio.origin}/record`);
  await page.getByRole("button", { name: /^Open Smoke script/ }).click();
  await expect(page.getByText("Card 1 of 4", { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="Current card"]')).toContainText("Second");

  // Record a Take on Card 1 with the stubbed transport. Start shows a Stop
  // control and a recording status, and pauses structural edits (flip stays
  // available). This is not a real-microphone or audio-quality check.
  await expect(page.getByRole("button", { name: "Record card", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Record card", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop recording", exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="Recording status"]')).toContainText("Recording card 1");
  await expect(page.getByRole("button", { name: "Split at cursor", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Merge with next", exact: true })).toBeDisabled();
  // Flipping cards mid-recording stays available and must not reassign the Take.
  await page.getByRole("button", { name: "Next card", exact: true }).click();
  await expect(page.getByText("Card 2 of 4", { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="Recording status"]')).toContainText("Recording card 1");
  await page.getByRole("button", { name: "Previous card", exact: true }).click();
  await page.getByRole("button", { name: "Stop recording", exact: true }).click();

  // The Take is bound to the Card recording started on (Card 1), not the Card
  // flipped to during recording (Card 2).
  await expect(page.getByLabel("Take 1 playback", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Next card", exact: true }).click();
  await expect(page.getByText("No takes yet for this card.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Previous card", exact: true }).click();

  // Single-Take playback: load the real synthetic WAV and confirm the media
  // response succeeds and decodes to a non-zero duration — not merely that the
  // <audio> element rendered.
  const audioUrl = await page.getByLabel("Take 1 playback", { exact: true }).getAttribute("src");
  // The media endpoint is served behind the backend token; fetch it from the
  // page (which carries the auth header) to prove the audio element can get the
  // file, not just that its src is set.
  const fetched = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return {
      status: response.status,
      contentType: response.headers.get("content-type"),
      bytes: (await response.arrayBuffer()).byteLength,
    };
  }, audioUrl);
  expect(fetched.status).toBe(200);
  expect(fetched.contentType).toContain("audio/wav");
  expect(fetched.bytes).toBeGreaterThan(44);
  const duration = await page.getByLabel("Take 1 playback", { exact: true }).evaluate(
    (element) =>
      new Promise((resolveDuration, rejectDuration) => {
        const audio = /** @type {HTMLAudioElement} */ (element);
        const settle = () =>
          audio.duration > 0
            ? resolveDuration(audio.duration)
            : rejectDuration(new Error(`duration was ${audio.duration}`));
        if (audio.readyState >= 1) return settle();
        audio.addEventListener("loadedmetadata", settle, { once: true });
        audio.addEventListener("error", () => rejectDuration(new Error("audio failed to load")), { once: true });
        audio.load();
        setTimeout(() => rejectDuration(new Error("audio metadata timed out")), 8000);
      }),
  );
  expect(duration).toBeGreaterThan(0);
  await page.screenshot({ path: "test-results/mvp-narration-record.png" });

  // Retake → select → preview → export, with the transport stubbed. The first
  // Take is the default Selection; a retake never auto-replaces it; the narrator
  // picks explicitly. (Synthetic WAV; not a real-capture or audio-quality check.)
  await expect(page.getByLabel("Take 1 selected", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Record card", exact: true }).click();
  await page.getByRole("button", { name: "Stop recording", exact: true }).click();
  await expect(page.getByLabel("Take 2 playback", { exact: true })).toHaveCount(1);
  // The retake did NOT change the Selection: Take 1 is still selected.
  await expect(page.getByLabel("Take 1 selected", { exact: true })).toHaveCount(1);
  // Explicitly choose Take 2; the Selection follows.
  await page.getByRole("button", { name: "Use take 2", exact: true }).click();
  await expect(page.getByLabel("Take 2 selected", { exact: true })).toHaveCount(1);

  // Export is gated: the other three Cards have no Selection yet, and the blocked
  // message names them by reading position.
  await expect(page.getByLabel("Export blocked", { exact: true })).toContainText(
    "Card 2",
  );
  await expect(page.getByRole("link", { name: "Export narration", exact: true })).toHaveCount(0);

  // Record a Selection for the remaining Cards so the narration can assemble.
  for (let card = 2; card <= 4; card += 1) {
    await page.getByRole("button", { name: "Next card", exact: true }).click();
    await expect(page.getByText(`Card ${card} of 4`, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Record card", exact: true }).click();
    await page.getByRole("button", { name: "Stop recording", exact: true }).click();
  }

  // With every Card selected, the Assembled Audio previews and exports.
  const preview = page.getByLabel("Assembled narration preview", { exact: true });
  await expect(preview).toHaveCount(1);
  const exportLink = page.getByRole("link", { name: "Export narration", exact: true });
  await expect(exportLink).toBeVisible();

  const previewDuration = await preview.evaluate(
    (element) =>
      new Promise((resolveDuration, rejectDuration) => {
        const audio = /** @type {HTMLAudioElement} */ (element);
        const settle = () =>
          audio.duration > 0
            ? resolveDuration(audio.duration)
            : rejectDuration(new Error(`duration was ${audio.duration}`));
        if (audio.readyState >= 1) return settle();
        audio.addEventListener("loadedmetadata", settle, { once: true });
        audio.addEventListener("error", () => rejectDuration(new Error("preview failed to load")), { once: true });
        audio.load();
        setTimeout(() => rejectDuration(new Error("preview metadata timed out")), 8000);
      }),
  );
  expect(previewDuration).toBeGreaterThan(0);

  // The exported WAV is the exact same audio as the preview — fetched from the
  // page (which carries the backend token), compared byte for byte.
  const previewSrc = await preview.getAttribute("src");
  const exportHref = await exportLink.getAttribute("href");
  const sameBytes = await page.evaluate(async ([previewUrl, exportUrl]) => {
    const [a, b] = await Promise.all([
      fetch(previewUrl).then((r) => r.arrayBuffer()),
      fetch(exportUrl).then(async (r) => ({
        type: r.headers.get("content-type"),
        buf: await r.arrayBuffer(),
      })),
    ]);
    const x = new Uint8Array(a);
    const y = new Uint8Array(b.buf);
    const equal = x.length === y.length && x.every((v, i) => v === y[i]);
    return { equal, bytes: x.length, exportType: b.type };
  }, [previewSrc, exportHref]);
  expect(sameBytes.exportType).toContain("audio/wav");
  expect(sameBytes.bytes).toBeGreaterThan(44);
  expect(sameBytes.equal).toBe(true);
  await page.screenshot({ path: "test-results/mvp-narration-export.png" });

  // Editing a Card that has a Selection surfaces the snapshot-difference warning
  // immediately on Save — without reopening the session. Navigate back to Card 1
  // (it has Takes and a Selection from the retake flow above).
  await page.getByRole("button", { name: "Previous card", exact: true }).click();
  await page.getByRole("button", { name: "Previous card", exact: true }).click();
  await page.getByRole("button", { name: "Previous card", exact: true }).click();
  await expect(page.getByText("Card 1 of 4", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Snapshot difference", { exact: true })).toHaveCount(0);
  await page.getByLabel("Edit current card", { exact: true }).fill("Second — reworded after recording.");
  await page.getByRole("button", { name: "Save card", exact: true }).click();
  await expect(page.locator('[aria-label="Current card"]')).toContainText("reworded after recording");
  // The warning must be visible now, not only after an Open/reopen.
  await expect(page.getByLabel("Snapshot difference", { exact: true })).toBeVisible();

  // Merging a Card that already has Takes is refused with the preserve-original
  // prompt the spec requires — a clear, safe business message, not a generic
  // "invalid request".
  await page.getByRole("button", { name: "Merge with next", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/preserve/i);
  await expect(page.getByRole("alert")).not.toContainText(/invalid narration request/i);
  await page.screenshot({ path: "test-results/mvp-narration-has-takes.png" });
});
