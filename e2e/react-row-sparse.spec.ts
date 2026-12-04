import { expect, test } from "@playwright/test";

test("React saves again after a sparse array slot becomes explicit undefined", async ({ page }) => {
  await page.goto("/tests/react-row-sparse.html");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("body > output")).toHaveText("hole:1");
  await page.getByRole("button", { name: "Patch" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("body > output")).toHaveText("explicit:2");
});
