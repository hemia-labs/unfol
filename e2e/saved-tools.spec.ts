import { expect, test } from "@playwright/test";

for (const renderer of ["dom", "react"]) {
  test(`${renderer} opens the current version with the restored draft`, async ({ page }) => {
    await page.goto(`/tests/saved-tools.html?${renderer}&restored`);

    await expect(page.locator("#opened")).toHaveText("0:current:none");
    await expect(page.locator("#without-state")).toHaveText("1:recovered:1.1->1.2");
    await expect(page.getByLabel("Inspection note")).toHaveValue("restored draft");
    await expect(page.locator("#calls")).toHaveText("0");

    await page.getByRole("button", { name: "Save inspection" }).click();
    await expect(page.locator("#calls")).toHaveText("1");
    await expect(page.locator("#receipt")).toHaveText("restored draft");
  });

  test(`${renderer} recovers an archived tool and keeps its draft without repeating business operations`, async ({ page }) => {
    await page.goto(`/tests/saved-tools.html?${renderer}`);

    await expect(page.locator("#opened")).toHaveText("2:recovered:1.1->1.2");
    await expect(page.getByLabel("Revision")).toHaveText("Revision 1");
    const note = page.getByLabel("Inspection note");
    await expect(note).toHaveValue("draft from v1");
    await expect(page.locator("#calls")).toHaveText("0");

    await note.fill("draft in progress");
    await page.getByRole("button", { name: "Revise tool" }).click();
    await expect(page.getByLabel("Revision")).toHaveText("Revision 2");
    await expect(note).toHaveValue("draft in progress");
    await expect(page.locator("#calls")).toHaveText("0");

    await page.getByRole("button", { name: "Try broken revision" }).click();
    await expect(page.getByRole("alert")).toContainText("UNKNOWN_ACTION root.children[1].on.save.action");
    await expect(page.getByLabel("Revision")).toHaveText("Revision 2");
    await expect(note).toHaveValue("draft in progress");
    await expect(page.locator("#calls")).toHaveText("0");

    await page.getByRole("button", { name: "Save inspection" }).click();
    await expect(page.locator("#calls")).toHaveText("1");
    await expect(page.locator("#receipt")).toHaveText("draft in progress");
  });
}
