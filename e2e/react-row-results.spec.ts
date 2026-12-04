import { expect, test } from "@playwright/test";

declare global { interface Window { finishRowA(mode: "success" | "error"): void } }

for (const outcome of ["error", "success"] as const) {
  test(`React keeps a reused row's ${outcome} result`, async ({ page }) => {
    await page.goto("/tests/react-row-results.html");
    const status = page.getByRole("status", { name: "Status A" });
    await page.getByRole("button", { name: "Save A" }).click();
    await expect(status).toHaveText("pending");
    await page.getByRole("button", { name: "Update B" }).click();
    await expect(status).toHaveText("pending");
    await page.evaluate(mode => window.finishRowA(mode), outcome);
    await expect(status).toHaveText(outcome === "success" ? "success" : "error");
    if (outcome === "error") await expect(page.locator("#error")).toHaveText("A failed");
  });
}
