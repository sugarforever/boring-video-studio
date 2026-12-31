import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, MODEL_REPLY } from "./harness";

test("剪辑仔: reachable from the mode switcher, starts at the intake", async ({ page, studio }) => {
  await page.goto(`${studio.origin}/record`);
  await page.getByRole("link", { name: "剪辑仔", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cut your footage into an explainer.", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "剪辑仔", exact: true })).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: "test-results/mvp-cut.png" });
});

test("剪辑仔: the agent panel keeps one connection while the page refreshes the project", async ({ page, studio }) => {
  const created = await page.request.post(`${studio.origin}/api/cut/sessions`, {
    headers: { origin: studio.origin },
    data: { title: "Steady panel", brief: "test", aspectRatio: "16:9", length: "", sources: ["https://example.com/a.mp4"] },
  });
  const { id } = await created.json();
  const connects: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/events")) connects.push(request.url());
  });
  await page.goto(`${studio.origin}/cut?project=${id}`);
  const panel = page.getByRole("complementary", { name: "剪辑仔 assistant" });
  await expect(panel.getByText(MODEL_REPLY)).toBeVisible();
  await expect(panel.getByText("Idle", { exact: true })).toBeVisible();
  expect(connects).toHaveLength(1);
  // Each refresh of the project after the agent moves must not rebuild the
  // panel: a rebuild reconnects the stream, which reads as another move.
  connects.length = 0;
  await page.waitForTimeout(5000);
  expect(connects).toEqual([]);
});

test("剪辑仔: after a failed run, the notice follows model switches and sign-in refusals", async ({ page, studio }) => {
  // A model that refuses every chat, so the project's first run fails.
  const refusing = createServer((request, response) => {
    response.writeHead(request.method === "GET" ? 200 : 400, { "content-type": "application/json" });
    response.end(JSON.stringify(request.method === "GET" ? { data: [{ id: "refusing-model", created: 1 }] } : { error: { message: "refused" } }));
  });
  await new Promise<void>((done) => refusing.listen(0, "127.0.0.1", done));
  try {
    const post = (path: string, data: unknown) => page.request.post(`${studio.origin}${path}`, { headers: { origin: studio.origin }, data });
    const settings = await (await page.request.get(`${studio.origin}/api/settings`)).json();
    const saved = await post("/api/settings", {
      providers: [
        ...settings.providers,
        { id: "refusing", name: "Refusing", service: "custom", protocol: "openai-completions", authMode: "api_key", apiKey: "x",
          baseUrl: `http://127.0.0.1:${(refusing.address() as AddressInfo).port}/v1`, modelId: "refusing-model" },
        // Never signed in: a send on it is refused before any run, without calling OpenAI.
        { id: "codex", name: "OpenAI Codex", service: "openai-codex", authMode: "oauth", modelId: "gpt-6.1-sol" },
      ],
      defaultProviderId: "refusing",
    });
    expect(saved.ok(), await saved.text()).toBe(true);
    const { id } = await (await post("/api/cut/sessions", {
      title: "Failed first run", brief: "test", aspectRatio: "16:9", length: "", sources: ["https://example.com/a.mp4"],
    })).json();
    await page.goto(`${studio.origin}/cut?project=${id}`);
    const panel = page.getByRole("complementary", { name: "剪辑仔 assistant" });
    const notice = panel.getByRole("status").filter({ hasText: "The last run failed" });
    await expect(notice).toContainText("pick another in the menu above first", { timeout: 30000 });

    const pick = async (model: string) => {
      await panel.getByRole("button", { name: "Change model" }).click();
      await page.getByRole("dialog", { name: "Choose provider and model" }).getByRole("button", { name: model, exact: true }).click();
    };
    await pick("gpt-6.1-sol");
    await expect(notice).toContainText("Switched to gpt-6.1-sol. Send a message to try again.");

    // A refusal names the provider and what to do, and the notice stops inviting a retry.
    await panel.getByLabel("Message 剪辑仔").fill("继续");
    await panel.getByRole("button", { name: "Send" }).click();
    const refusal = panel.getByRole("alert");
    await expect(refusal).toHaveText("OpenAI Codex isn't signed in. Sign in under Settings › Providers, or pick another model.");
    await expect(notice).toBeHidden();

    await pick("local");
    await expect(refusal).toBeHidden();
    await expect(notice).toContainText("Switched to local. Send a message to try again.");

    await panel.getByLabel("Message 剪辑仔").fill("继续");
    await panel.getByRole("button", { name: "Send" }).click();
    await expect(panel.getByText(MODEL_REPLY)).toBeVisible();
    await expect(notice).toBeHidden();
  } finally {
    refusing.closeAllConnections();
    await new Promise((done) => refusing.close(done));
  }
});
