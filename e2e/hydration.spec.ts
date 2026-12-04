import { expect, test } from "@playwright/test";

test("React hydrates a table row without moving the internal marker", async ({ page }) => {
  await page.goto("/tests/hydration.html");
  await expect(page.getByRole("row", { name: "Order A-17" })).toBeVisible();
  const state = await page.evaluate(() => ({
    errors: (window as unknown as { hydrationErrors: unknown[] }).hydrationErrors.length,
    fosterParented: document.querySelectorAll("body > template, body > span").length,
    templateInBody: !!document.querySelector("tbody > template"),
  }));
  expect(state.errors).toBe(0);
  expect(state.fosterParented).toBe(0);
  expect(state.templateInBody).toBe(false);
});
