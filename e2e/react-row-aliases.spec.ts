import { expect, test } from "@playwright/test";

test("React sends the patched shared references to a reused row action", async ({ page }) => {
  await page.goto("/tests/react-row-aliases.html");
  await page.getByRole("button", { name: "Patch" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("output")).toHaveText("shared");
});
