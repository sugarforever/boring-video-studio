import { test, expect } from "./harness";

test("剪辑仔: reachable from the mode switcher, starts at the intake", async ({ page, studio }) => {
  await page.goto(`${studio.origin}/record`);
  await page.getByRole("link", { name: "剪辑仔", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cut your footage into an explainer.", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "剪辑仔", exact: true })).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: "test-results/mvp-cut.png" });
});
