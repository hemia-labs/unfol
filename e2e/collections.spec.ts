import { expect, test } from "@playwright/test";

for (const renderer of ["native", "react"]) {
  test(`${renderer} uses the same keyed collection spec and dispatches only the edited record`, async ({ page }) => {
    await page.goto(`/?${renderer}`);
    await page.addScriptTag({ type: "module", url: "/tests/collections.tsx" });
    const first = page.getByRole("textbox", { name: "First" });
    const second = page.getByRole("textbox", { name: "Second" });
    await first.fill("A");
    await second.fill("B");
    await page.getByRole("button", { name: "Reverse" }).click();
    await expect(page.getByRole("textbox").first()).toHaveAccessibleName("Second");
    await expect(first).toHaveValue("A");
    await expect(second).toHaveValue("B");
    await expect(page.locator("output")).toBeEmpty();
    await page.getByRole("button", { name: "Save" }).last().click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "A" }));
  });
}
