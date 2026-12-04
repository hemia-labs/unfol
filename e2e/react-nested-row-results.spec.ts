import { expect, test } from "@playwright/test";

declare global { interface Window { finishNestedRowA(mode: "success" | "error"): void } }

test("React keeps an async result in a reused nested row", async ({ page }) => {
  await page.goto("/tests/react-nested-row-results.html");
  const status = page.getByRole("status", { name: "Status A1" });
  await page.getByRole("button", { name: "Save A1" }).click();
  await expect(status).toHaveText("pending");
  await page.getByRole("button", { name: "Update B" }).click();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => window.finishNestedRowA("error"));
  await expect(status).toHaveText("error");
  await expect(page.locator("#error")).toHaveText("A1 failed");
});
