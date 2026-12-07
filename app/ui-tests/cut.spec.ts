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
