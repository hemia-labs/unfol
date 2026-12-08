import { expect, test } from "@playwright/test";

// DOM snapshots also read nodeType, which this test counts.
test.use({ trace: { mode: process.env.CI ? "retain-on-failure" : "off", snapshots: false } });

test("React does not traverse every row when one row is edited without pending saves", async ({ page }) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "nodeType")!;
    const fixture = window as unknown as { buttonReads?: number };
    fixture.buttonReads = 0;
    Object.defineProperty(Node.prototype, "nodeType", {
      configurable: true,
      get() {
        if ((this as Element).tagName === "BUTTON") fixture.buttonReads = (fixture.buttonReads ?? 0) + 1;
        return descriptor.get!.call(this);
      },
    });
  });
  await page.goto("/tests/collections.html?react&manyRows");
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(500);
  await page.evaluate(() => { (window as unknown as { buttonReads?: number }).buttonReads = 0; });
  await page.getByRole("textbox", { name: "Row 250" }).fill("edited");
  const after = await page.evaluate(() => (window as unknown as { buttonReads?: number }).buttonReads ?? 0);
  expect(after).toBe(0);
});
