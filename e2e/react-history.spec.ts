import { expect, test } from "@playwright/test";

test.use({ channel: "chromium", launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] } });

test("React keeps action tracking after a back-forward cache restore", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&lateReject");
  await page.evaluate(() => window.addEventListener("pageshow", event => {
    if (event.persisted) document.body.dataset.restored = "yes";
  }));
  const save = page.getByRole("button", { name: "Save" });
  const status = page.getByRole("status", { name: "Save status" });
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await save.first().click();
  await expect(status.first()).toHaveText("pending");

  await page.goto("about:blank");
  await page.goBack({ waitUntil: "commit" });
  await expect(page.locator("body")).toHaveAttribute("data-restored", "yes");
  const reject = () => page.evaluate(() =>
    (window as unknown as { rejectSave(error: Error): void }).rejectSave(new Error("after restore")));
  await reject();
  await expect(status.first()).toHaveText("error");
  await page.getByRole("textbox", { name: "Second" }).fill("approved");
  await save.nth(1).click();
  await expect(status.nth(1)).toHaveText("pending");
  await reject();
  await expect(status.nth(1)).toHaveText("error");
  await expect.poll(() => page.evaluate(() => (window as unknown as { onErrorCalls: number }).onErrorCalls)).toBe(2);
});
