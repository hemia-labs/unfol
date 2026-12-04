import { expect, test } from "@playwright/test";

test("React sends the patched binary buffer to a row action", async ({ page }) => {
  await page.goto("/tests/react-row-binary.html");
  await page.getByRole("button", { name: "Patch" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("output")).toHaveText("6:true");
});
