import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { test, expect } from "./harness";

const run = promisify(execFile);

test("Production: Review a Topic and an Article with Comments, Threads, Reviews, Approvals and the Inbox", async ({ page, studio }) => {
  // Production mode: reachable from the mode switcher. Point the Productions
  // folder at the temporary directory, start from a Topic, and talk to the agent
  // working in the new folder.
  await page.goto(`${studio.origin}/cut`);
  await page.getByRole("link", { name: "Production", exact: true }).click();
  await expect(page.getByRole("heading", { name: "New Production", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Production", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const productionsFolder = join(studio.directory, "Productions");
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
  await expect(page.getByLabel("2 Draft Comments", { exact: true })).toHaveText("2");
  // Nothing reached the Production folder yet.
  expect((await readdir(join(productionPath, "review", "threads"))).length).toBe(threadFilesBefore);
  await page.getByRole("button", { name: /^Review( \d+ Draft Comments)?$/ }).click();
  const reviewPanel = page.getByRole("region", { name: "Finish your Review", exact: true });
  await expect(reviewPanel.getByText("Covers Topic, Article", { exact: true })).toBeVisible();
  await expect(reviewPanel.locator("li")).toHaveCount(2);
  await reviewPanel.getByLabel("Review summary", { exact: true }).fill("Tighten both.");
  await reviewPanel.getByLabel("Request Changes", { exact: true }).check();
  await page.screenshot({ path: "test-results/mvp-production-review.png" });
  await reviewPanel.getByRole("button", { name: "Submit Review", exact: true }).click();
  await expect(reviewPanel).toHaveCount(0);
  await expect(page.getByLabel(/Draft Comments$/)).toHaveCount(0);
  await expect(page.getByRole("article", { name: /^Thread t[0-9a-f]{8}$/ }).filter({ hasText: "Shorter title, please." })).toBeVisible();
  const reviewManifest = JSON.parse(await readFile(join(productionPath, "review", "manifest.json"), "utf8"));
  expect(reviewManifest.reviews).toHaveLength(1);
  expect(reviewManifest.reviews[0]).toMatchObject({ verdict: "request_changes", summary: "Tighten both." });
  expect(reviewManifest.reviews[0].artifacts.map((a) => a.id)).toEqual(["topic", "article"]);
  expect(reviewManifest.reviews[0].threads).toHaveLength(2);
  expect((await readdir(join(productionPath, "review", "threads"))).length).toBe(threadFilesBefore + 2);

  // Approve the Topic as shown; when its file changes, the Approval is Stale.
  await page.getByRole("button", { name: /^Review( \d+ Draft Comments)?$/ }).click();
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
  await page.getByRole("button", { name: /^Review( \d+ Draft Comments)?$/ }).click();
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
});

test("Production: start from an Article, pasted or as a Markdown file", async ({ page, studio }) => {
  await page.goto(`${studio.origin}/productions`);
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const productionsFolder = join(studio.directory, "Productions");
  await page.getByLabel("Productions folder", { exact: true }).fill(productionsFolder);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(productionsFolder, { exact: true })).toBeVisible();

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
});
