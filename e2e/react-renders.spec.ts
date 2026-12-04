import { expect, test } from "@playwright/test";

declare global {
  interface Window { resetRenderCount(): void; renderCount(): number }
}

test("a React row patch renders only the changed row", async ({ page }) => {
  await page.goto("/tests/react-renders.html");
  await expect(page.getByText("Row 999")).toBeVisible();
  await page.evaluate(() => window.resetRenderCount());
  await page.getByRole("button", { name: "Patch row" }).click();
  await expect(page.getByText("changed")).toBeVisible();
  expect(await page.evaluate(() => window.renderCount())).toBe(1);
});
