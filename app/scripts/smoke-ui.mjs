import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connectBackend } from "../desktop/backend-client.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

const directory = await mkdtemp(join(tmpdir(), "boring-video-ui-"));
const requests = [];
const fixture = createServer(async (request, response) => {
  if (request.method === "GET") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ data: [{ id: "fixture-video-model", created: 1 }] }));
    return;
  }
  let raw = "";
  for await (const chunk of request) raw += chunk;
  requests.push({ body: JSON.parse(raw), authorization: request.headers.authorization });
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const [delta, finish_reason] of [[{ role: "assistant", content: "Video workspace ready" }, null], [{}, "stop"]])
    response.write(`data: ${JSON.stringify({ id: "ui", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  response.end("data: [DONE]\n\n");
});
await new Promise(resolve => fixture.listen(0, "127.0.0.1", resolve));
let backend, browser;
try {
  backend = await connectBackend({ directory, node: process.execPath, server: resolve("server.mjs"), env: {
    CHAT_BASE_URL: `http://127.0.0.1:${fixture.address().port}/v1`, CHAT_MODEL_ID: "local", CHAT_API_KEY: "",
    // Stub the Swift capture transport with an in-process fake that writes a
    // valid silent WAV. This drives the record → playback UI with no helper and
    // no microphone; it is NOT a real-capture or audio-quality check.
    NARRATION_CAPTURE_FAKE: "1",
  } });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, extraHTTPHeaders: { authorization: `Bearer ${backend.token}` } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(backend.origin);
  await expect(page.getByRole("heading", { name: /Good videos start/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect a model", exact: true })).toBeEnabled();
  await mkdir("test-results", { recursive: true });
  await page.screenshot({ path: "test-results/mvp-welcome.png" });
  await page.getByRole("button", { name: "Connect a model", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Add a provider", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Account sign-in/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /ChatGPT \(Codex\)/ })).toBeVisible();
  await expect(page.locator('a[href*="/github-copilot?auth=oauth"]')).toBeVisible();
  const navigation = page.getByRole("navigation", { name: "Settings categories" });
  await expect(navigation.getByRole("link")).toHaveCount(2);
  await page.screenshot({ path: "test-results/mvp-providers.png" });
  await page.getByRole("link", { name: /^DeepSeek/ }).click();
  await expect(page.getByText("https://api.deepseek.com", { exact: true })).toBeVisible();
  await expect(page.getByLabel("API key", { exact: true })).toBeVisible();
  // No key has been supplied, so this preset view must not contact a live provider.
  await page.goto(`${backend.origin}/settings/providers/new`);
  await page.getByRole("link", { name: "Custom provider", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Video fixture");
  await page.getByLabel("Base URL", { exact: true }).fill(`http://127.0.0.1:${fixture.address().port}/v1`);
  await page.getByLabel("API key", { exact: true }).fill("fixture-key");
  await expect(page.getByLabel("Default model ID", { exact: true })).toHaveValue("fixture-video-model");
  await expect(page.getByRole("status")).toContainText("Saved");
  await expect(page.getByLabel("API key", { exact: true })).toHaveValue("");
  await page.goto(`${backend.origin}/settings/providers`);
  await page.getByRole("button", { name: "Set Video fixture as default", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved");
  await page.getByRole("link", { name: "Back to conversations", exact: false }).click();
  await page.getByRole("button", { name: "Start a conversation", exact: true }).click();
  await page.getByRole("button", { name: "Conversation skills", exact: true }).click();
  await expect(page.getByLabel("Use boring-video", { exact: true })).toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByLabel("Message", { exact: true }).fill("$boring-video Help me plan a short video.");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByText("Video workspace ready", { exact: true })).toBeVisible({ timeout: 15000 });
  expect(requests[0].authorization).toBe("Bearer fixture-key");
  expect(JSON.stringify(requests[0].body.messages)).toContain("Available installed skills");
  expect(JSON.stringify(requests[0].body.messages)).toContain("boring-video");
  await page.reload();
  await expect(page.getByText("Video workspace ready", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/mvp-chat.png" });
  await page.goto(`${backend.origin}/settings/skills`);
  await expect(page.locator(".installed-row")).toHaveCount(14);
  await expect(page.getByRole("button", { name: "Remove boring-video", exact: true })).toHaveCount(0);
  await page.screenshot({ path: "test-results/mvp-skills.png" });

  // 剪辑仔 mode: reachable from the mode switcher, starts at the intake.
  await page.goto(`${backend.origin}/record`);
  await page.getByRole("link", { name: "剪辑仔", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cut your footage into an explainer.", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "剪辑仔", exact: true })).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: "test-results/mvp-cut.png" });

  // Production mode: reachable from the mode switcher. Point the Productions
  // folder at the temporary directory, start from a Topic, and talk to the agent
  // working in the new folder.
  await page.getByRole("link", { name: "Production", exact: true }).click();
  await expect(page.getByRole("heading", { name: "New Production", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Production", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const productionsFolder = join(directory, "Productions");
  await page.getByLabel("Productions folder", { exact: true }).fill(productionsFolder);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(productionsFolder, { exact: true })).toBeVisible();
  await page.getByLabel("Topic", { exact: true }).fill("Why agent skills beat long prompts");
  await page.getByRole("button", { name: "Start Production", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Why agent skills beat long prompts", exact: true })).toBeVisible();
  await expect(page.getByText("Video workspace ready", { exact: true }).last()).toBeVisible({ timeout: 15000 });
  const [productionFolder] = await readdir(productionsFolder);
  expect(await readFile(join(productionsFolder, productionFolder, "BRIEF.md"), "utf8")).toContain("Starting Point: Topic");
  // Artifacts appear as the agent writes them, grouped by Review Point, without
  // a reload. Text renders as Markdown and exports as a Markdown file.
  const productionPath = join(productionsFolder, productionFolder);
  await mkdir(join(productionPath, "content"), { recursive: true });
  await writeFile(join(productionPath, "content", "TOPIC.md"), "# Skills beat prompts\n\nA **reusable** procedure.\n");
  const whatToSay = page.getByRole("region", { name: "What to Say", exact: true });
  await expect(whatToSay.getByRole("button", { name: "Topic", exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("heading", { name: "Skills beat prompts", exact: true })).toBeVisible();
  await expect(page.locator(".markdown strong")).toHaveText("reusable");
  await expect(page.getByRole("link", { name: "Export Markdown", exact: true })).toHaveAttribute("href", /content\/TOPIC\.md\?download=1$/);
  await mkdir(join(productionPath, "scenes", "s01"), { recursive: true });
  await writeFile(join(productionPath, "scenes", "s01", "SCENE.md"), "# Scene 1\n");
  const picture = page.getByRole("region", { name: "Picture", exact: true });
  await picture.getByRole("button", { name: "Scene s01", exact: true }).click({ timeout: 10000 });
  await expect(page.getByText("The composition viewer arrives with Picture review.", { exact: false })).toBeVisible();
  await whatToSay.getByRole("button", { name: "Topic", exact: true }).click();
  // Comment on selected words: they stay highlighted, the Thread sits beside
  // the text, and the agent's reply (written with the review helper) appears.
  await expect(page.locator(".markdown strong")).toHaveText("reusable");
  await page.locator(".markdown p").evaluate((paragraph) => {
    const strong = paragraph.querySelector("strong").firstChild;
    const tail = strong.parentNode.nextSibling;
    const range = document.createRange();
    range.setStart(strong, 0);
    range.setEnd(tail, " procedure".length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    paragraph.closest(".markdown").dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await page.getByLabel("Comment", { exact: true }).fill("Say what makes it reusable.");
  await page.getByRole("button", { name: "Send Comment", exact: true }).click();
  await expect(page.locator(".markdown mark.anchor")).toHaveText(["reusable", " procedure"]);
  const threadCard = page.getByRole("article", { name: /^Thread t[0-9a-f]{8}$/ });
  await expect(threadCard.locator("blockquote")).toHaveText("**reusable** procedure");
  await expect(threadCard.getByText("Say what makes it reusable.", { exact: true })).toBeVisible();
  const [threadFile] = await readdir(join(productionPath, "review", "threads"));
  await run(process.execPath, [resolve("../skills/boring-video/boring-video/scripts/review.mjs"), "reply", threadFile.replace(/\.md$/, ""), "Added a line on reuse."], { cwd: productionPath });
  await expect(threadCard.getByText("Added a line on reuse.", { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(threadCard.getByText("Agent", { exact: true })).toBeVisible();
  // A second Comment over part of the same words: the shared word carries both Threads.
  const overlapping = await page.evaluate(async () => {
    const [{ id }] = await (await fetch("/api/productions")).json();
    const response = await fetch(`/api/productions/${id}/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ artifactId: "topic", anchor: { quote: "reusable", prefix: "A **", suffix: "** procedure" }, body: "Or say 'repeatable'?" }),
    });
    return response.status;
  });
  expect(overlapping).toBe(201);
  await expect(page.locator(".markdown mark.anchor.overlap")).toHaveText("reusable", { timeout: 10000 });
  expect((await page.locator(".markdown mark.anchor.overlap").getAttribute("data-threads")).split(" ")).toHaveLength(2);
  await expect(page.getByRole("button", { name: "Open 2", exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/mvp-production.png" });
  // The source view shows the same Threads at the same words, Markdown included,
  // and a Comment made there shows at its words in the rendered view.
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.locator(".markdown.source-view mark.anchor")).toHaveText(["**", "reusable", "** procedure"]);
  // The source view stays in the document column, under the view switch.
  const sourceBox = await page.locator(".markdown.source-view").boundingBox();
  const switchBox = await page.getByRole("group", { name: "View", exact: true }).boundingBox();
  expect(sourceBox.y).toBeGreaterThan(switchBox.y);
  expect(Math.abs(sourceBox.x - switchBox.x)).toBeLessThan(2);
  await page.locator('.markdown.source-view .line[data-line="1"]').evaluate((line) => {
    const text = line.firstChild;
    const range = document.createRange();
    range.setStart(text, "# ".length);
    range.setEnd(text, "# Skills beat".length);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    line.closest(".markdown").dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await page.getByLabel("Comment", { exact: true }).fill("Name the skill.");
  await page.getByRole("button", { name: "Send Comment", exact: true }).click();
  await expect(page.getByRole("button", { name: "Open 3", exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/mvp-production-source.png" });
  await page.getByRole("button", { name: "Rendered", exact: true }).click();
  await expect(page.locator(".markdown h1 mark.anchor")).toHaveText("Skills beat");
  await threadCard.first().getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(page.getByRole("button", { name: "Resolved 1", exact: true })).toBeVisible();
  await expect(page.locator(".markdown mark.anchor")).toHaveText(["Skills beat", "reusable"]);
  // The agent rewrites the sentence: the Thread on "reusable" is Outdated and
  // keeps its quote; the heading's Thread follows its words.
  await writeFile(join(productionPath, "content", "TOPIC.md"), "# Skills beat prompts\n\nAn intro line.\n\nA skill is a repeatable routine.\n");
  await expect(page.getByRole("button", { name: "Outdated 1", exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".markdown mark.anchor")).toHaveText(["Skills beat"]);
  await page.getByRole("button", { name: "Outdated 1", exact: true }).click();
  const outdatedCard = page.getByRole("article", { name: /^Thread t[0-9a-f]{8}$/ });
  await expect(outdatedCard).toHaveCount(1);
  await expect(outdatedCard.getByText("Outdated", { exact: true })).toBeVisible();
  await expect(outdatedCard.locator("blockquote")).toHaveText("reusable");

  // A pending Review across two Artifacts: Draft Comments stay with the user
  // until one Review submits them all with one Verdict.
  await page.getByRole("button", { name: "Open 2", exact: false }).click();
  const threadFilesBefore = (await readdir(join(productionPath, "review", "threads"))).length;
  await writeFile(join(productionPath, "content", "ARTICLE.md"), "# The article\n\nSkills are written once and used many times.\n");
  await whatToSay.getByRole("button", { name: "Article", exact: true }).click({ timeout: 10000 });
  await expect(page.getByRole("heading", { name: "The article", exact: true })).toBeVisible();
  await page.locator(".markdown p").evaluate((paragraph) => {
    const text = paragraph.firstChild;
    const range = document.createRange();
    range.setStart(text, "Skills are ".length);
    range.setEnd(text, "Skills are written once".length);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    paragraph.closest(".markdown").dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await page.getByLabel("Comment", { exact: true }).fill("Say who writes them.");
  await page.getByRole("button", { name: "Add to Review", exact: true }).click();
  await expect(page.getByRole("article", { name: /^Draft Comment d[0-9a-f]{8}$/ })).toContainText("Say who writes them.");
  await expect(page.locator(".markdown mark.anchor.draft")).toHaveText("written once");
  await whatToSay.getByRole("button", { name: "Topic", exact: true }).click();
  await page.getByRole("button", { name: "Comment on the whole Artifact", exact: true }).click();
  await page.getByLabel("Comment", { exact: true }).fill("Shorter title, please.");
  await page.getByRole("button", { name: "Add to Review", exact: true }).click();
  await expect(page.locator(".review .count")).toHaveText("2");
  // Nothing reached the Production folder yet.
  expect((await readdir(join(productionPath, "review", "threads"))).length).toBe(threadFilesBefore);
  await page.locator(".review .toggle").click();
  const reviewPanel = page.getByRole("region", { name: "Finish your Review", exact: true });
  await expect(reviewPanel.getByText("Covers Topic, Article", { exact: true })).toBeVisible();
  await expect(reviewPanel.locator("li")).toHaveCount(2);
  await reviewPanel.getByLabel("Review summary", { exact: true }).fill("Tighten both.");
  await reviewPanel.getByLabel("Request Changes", { exact: true }).check();
  await page.screenshot({ path: "test-results/mvp-production-review.png" });
  await reviewPanel.getByRole("button", { name: "Submit Review", exact: true }).click();
  await expect(reviewPanel).toHaveCount(0);
  await expect(page.locator(".review .count")).toHaveCount(0);
  await expect(page.getByRole("article", { name: /^Thread t[0-9a-f]{8}$/ }).filter({ hasText: "Shorter title, please." })).toBeVisible();
  const reviewManifest = JSON.parse(await readFile(join(productionPath, "review", "manifest.json"), "utf8"));
  expect(reviewManifest.reviews).toHaveLength(1);
  expect(reviewManifest.reviews[0]).toMatchObject({ verdict: "request_changes", summary: "Tighten both." });
  expect(reviewManifest.reviews[0].artifacts.map((a) => a.id)).toEqual(["topic", "article"]);
  expect(reviewManifest.reviews[0].threads).toHaveLength(2);
  expect((await readdir(join(productionPath, "review", "threads"))).length).toBe(threadFilesBefore + 2);

  // Approve the Topic as shown; when its file changes, the Approval is Stale.
  await page.locator(".review .toggle").click();
  await reviewPanel.getByLabel("Approve", { exact: true }).check();
  await reviewPanel.getByRole("button", { name: "Submit Review", exact: true }).click();
  await expect(whatToSay.getByRole("button", { name: /^Topic/ }).locator(".state")).toHaveText("Approved");
  await expect(page.locator(".view h2 .state")).toHaveText("Approved");
  await writeFile(join(productionPath, "content", "TOPIC.md"), "# Skills beat prompts, again\n\nRevised.\n");
  await expect(whatToSay.getByRole("button", { name: /^Topic/ }).locator(".state")).toHaveText("Stale", { timeout: 10000 });
  await expect(page.locator(".view h2 .state")).toHaveText("Approval Stale");

  // The agent raises a Review Request with the review helper: it waits in the
  // Inbox until a Review covers it. What to Say has not passed its Gate.
  const reviewHelper = resolve("../skills/boring-video/boring-video/scripts/review.mjs");
  await run(process.execPath, [reviewHelper, "request", "content/ARTICLE.md", "--note", "Tightened as asked."], { cwd: productionPath });
  const inbox = page.getByRole("region", { name: "Inbox", exact: true });
  const articleRequest = inbox.getByRole("button", { name: /Review Article/ });
  await expect(articleRequest).toContainText("Tightened as asked.", { timeout: 10000 });
  await expect(whatToSay.locator("h3 .gate")).toHaveText("Not passed");
  await page.screenshot({ path: "test-results/mvp-production-inbox.png" });
  await articleRequest.click();
  await expect(page.getByRole("heading", { name: "The article", exact: true })).toBeVisible();
  await page.locator(".review .toggle").click();
  await reviewPanel.getByLabel("Review summary", { exact: true }).fill("Better.");
  await reviewPanel.getByRole("button", { name: "Submit Review", exact: true }).click();
  await expect(inbox.getByText("Nothing waiting on you.", { exact: true })).toBeVisible();

  // The agent revises the reviewed Article and answers the Thread on "written
  // once": the difference from the Reviewed Version comes first, with the
  // Thread the Revision addressed beside it.
  const changesPanel = page.getByRole("region", { name: "Changes since your Review", exact: true });
  await expect(changesPanel).toHaveCount(0);
  const [articleThread] = JSON.parse(
    (await run(process.execPath, [reviewHelper, "threads", "--json", "--artifact", "article"], { cwd: productionPath })).stdout,
  );
  await writeFile(join(productionPath, "content", "ARTICLE.md"), "# The article\n\nAuthors write skills once; agents use them many times.\n");
  await run(process.execPath, [reviewHelper, "reply", articleThread.id, "Named the authors."], { cwd: productionPath });
  await expect(changesPanel).toBeVisible({ timeout: 10000 });
  await expect(changesPanel.locator(".line.del .text")).toHaveText(["Removed: Skills are written once and used many times."]);
  await expect(changesPanel.locator(".line.add .text")).toHaveText(["Added: Authors write skills once; agents use them many times."]);
  const addressed = changesPanel.getByRole("button", { name: /written once/ });
  await expect(addressed).toContainText("Agent replied", { timeout: 10000 });
  await expect(addressed).toContainText("Outdated");
  const panelBox = await changesPanel.boundingBox();
  const documentBox = await page.locator(".markdown").boundingBox();
  expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(documentBox.y);
  await page.screenshot({ path: "test-results/mvp-production-changes.png" });
  await addressed.click();
  await expect(page.locator(`#thread-${articleThread.id}`)).toBeInViewport();

  // Start from an Article both ways, using the real form and HTTP API.
  const pastedArticle = "  \n# Pasted Article\n\nKeep these words.  \n";
  await page.getByRole("button", { name: "New Production", exact: true }).click();
  await page.getByRole("combobox", { name: "Start from", exact: true }).selectOption("article");
  await page.getByLabel("Paste Article", { exact: true }).fill(pastedArticle);
  await expect(page.getByRole("button", { name: "Start Production", exact: true })).toBeDisabled();
  await page.getByRole("combobox", { name: "How to use the Article", exact: true }).selectOption("use-as-is");
  await page.getByRole("button", { name: "Start Production", exact: true }).click();
  await expect(page.locator("main > header").getByRole("heading", { name: "Pasted Article", exact: true })).toBeVisible();
  const pasted = (await readdir(productionsFolder)).find((name) => name.endsWith("-Pasted Article"));
  expect(await readFile(join(productionsFolder, pasted, "content/ARTICLE.md"), "utf8")).toBe(pastedArticle);
  const manifest = JSON.parse(await readFile(join(productionsFolder, pasted, "review/manifest.json"), "utf8"));
  expect(manifest.approvals.article.source).toBe("user-provided");

  const markdown = Buffer.from("\uFEFF# Markdown Article\r\n\r\n原稿。  ");
  await page.getByRole("button", { name: "New Production", exact: true }).click();
  await page.getByRole("combobox", { name: "Start from", exact: true }).selectOption("article");
  await page.getByLabel("Or choose a Markdown file", { exact: true }).setInputFiles({
    name: "article.md",
    mimeType: "text/markdown",
    buffer: markdown,
  });
  await page.getByRole("combobox", { name: "How to use the Article", exact: true }).selectOption("adapt-first");
  await page.getByRole("button", { name: "Start Production", exact: true }).click();
  await expect(page.locator("main > header").getByRole("heading", { name: "Markdown Article", exact: true })).toBeVisible();
  const imported = (await readdir(productionsFolder)).find((name) => name.endsWith("-Markdown Article"));
  expect(await readFile(join(productionsFolder, imported, "content/ARTICLE.md"))).toEqual(markdown);
  expect(await readdir(join(productionsFolder, imported))).not.toContain("review");

  // Narration recorder: import a Script, edit and reorder Cards, read Card by
  // Card, then reopen the RecordingSession and find the changes persisted.
  await page.goto(`${backend.origin}/record`);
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
  await page.goto(`${backend.origin}/record`);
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

  expect(errors).toEqual([]);
  console.log("MVP UI smoke passed: first-run setup, preset URL, account options, API-key save/model discovery, default selection, real pi chat, skills context, persisted history, 14 protected built-in skills, 剪辑仔 mode switch and intake, Production mode: Productions folder, start from a Topic with its Brief and agent, live Artifacts by Review Point with Markdown view and Export, a Comment on selected words with its highlight, Thread, agent reply via the review helper and Resolve, the same Threads in the source view and a Comment made there, an Outdated Thread after a rewrite, Draft Comments on two Artifacts submitted as one Review (manifest, Threads), Approve and a Stale Approval after the file changes, a helper-raised Review Request in the Inbox cleared by a Review, the difference from the Reviewed Version with the Threads a Revision addressed, Article import from pasted text and a Markdown file, narration import/edit/reorder/reopen, stubbed-transport record → Card-bound Take → single-Take playback, and retake → default Selection → explicit re-select → gated export (missing Cards named) → Assembled Audio preview whose exported WAV is byte-identical to the preview (synthetic WAV; real-microphone capture and audio quality remain on-device pending).");
} finally {
  await browser?.close();
  await backend?.close();
  fixture.closeAllConnections();
  await new Promise(resolve => fixture.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
