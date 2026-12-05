import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { call, productionSetup } from "./fixtures/production";
import { POST as createRoute } from "../src/routes/api/productions/+server";
import { GET as artifactsRoute } from "../src/routes/api/productions/[id]/artifacts/+server";

const start = (article: string, articleImport: string) =>
  call(createRoute, "POST", "/api/productions", { startingPoint: "article", article, articleImport });

test("using a pasted Article as is preserves it and approves exactly the imported version", async () => {
  const { messages } = await productionSetup();
  const article = "  \n# A copy of my Article\n\n**正文**  \n\n";
  const created = await start(article, "use-as-is");
  expect(created.status).toBe(201);
  expect(created.body).toMatchObject({ title: "A copy of my Article", startingPoint: "article" });

  const folder = created.body.folder;
  expect(JSON.parse(await readFile(join(folder, "production.json"), "utf8"))).toMatchObject({
    startingPoint: "article",
    articleImport: "use-as-is",
  });
  const file = join(folder, "content/ARTICLE.md");
  expect(await readFile(file, "utf8")).toBe(article);
  const manifest = JSON.parse(await readFile(join(folder, "review/manifest.json"), "utf8"));
  expect(manifest.approvals.article).toMatchObject({
    source: "user-provided",
    digest: createHash("sha256").update(article).digest("hex"),
    inputs: {},
  });
  expect(manifest.reviews).toEqual([]);

  const catalog = () => call(artifactsRoute, "GET", "/api/productions/id/artifacts", undefined, { id: created.body.id });
  expect((await catalog()).body.artifacts[0].review.approval.stale).toBe(false);
  await writeFile(file, article + "A new line.");
  expect((await catalog()).body.artifacts[0].review.approval.stale).toBe(true);
  expect(messages).toHaveLength(1);
  expect(messages[0].content).toContain("continue to Narration");
  expect(messages[0].content).toContain("content/ARTICLE.md");
});

test("adapt first preserves the imported text and asks the agent to adapt it and request a review", async () => {
  const { messages } = await productionSetup();
  const article = "\uFEFF# Borrowed time\r\n\r\nA claim worth grounding.  ";
  const created = await start(article, "adapt-first");
  expect(created.status).toBe(201);
  const folder = created.body.folder;
  expect(await readFile(join(folder, "content/ARTICLE.md"))).toEqual(Buffer.from(article));
  expect(await readdir(folder)).not.toContain("review");
  const catalog = await call(artifactsRoute, "GET", "/api/productions/id/artifacts", undefined, { id: created.body.id });
  expect(catalog.body.artifacts[0].review.approval).toBeUndefined();
  expect(messages).toHaveLength(1);
  expect(messages[0].content).toContain("adapt it for video");
  expect(messages[0].content).toContain("raise a Review Request for the Article");
  expect(messages[0].content).toContain("content master");
});

test("Article import requires both text and an import choice before creating a Production", async () => {
  const { messages, service } = await productionSetup();
  expect((await start(" \n\t", "use-as-is")).status).toBe(400);
  expect((await start("# Article", "unknown")).status).toBe(400);
  expect(await service.list()).toEqual([]);
  expect(messages).toEqual([]);
});
