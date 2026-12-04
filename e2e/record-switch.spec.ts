import { expect, test } from "@playwright/test";

for (const renderer of ["native", "react"]) {
  test(`${renderer} resets a record draft when the revision changes its ID`, async ({ page }) => {
    await page.goto(`/tests/record-switch.html?${renderer}`);
    const input = page.getByRole("textbox");
    await input.fill("draft for A");
    await page.getByRole("button", { name: "Switch to B" }).click();
    await expect(input).toHaveValue("");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: "B", draft: "" }));
    await input.fill("draft for B");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: "B", draft: "draft for B" }));
  });
}
