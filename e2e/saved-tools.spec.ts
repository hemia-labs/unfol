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
    const note = page.getByLabel("Inspection note");
    const revision = page.getByLabel("Revision");
    const calls = page.locator("#calls");

    await test.step("Open and migrate the archived tool", async () => {
      await page.goto(`/tests/saved-tools.html?${renderer}`);
      await expect(page.locator("#opened")).toHaveText("2:recovered:1.1->1.2");
      await expect(revision).toHaveText("Revision 1");
      await expect(note).toHaveValue("draft from v1");
      await expect(calls).toHaveText("0");
    });

    await test.step("Apply a revision and keep the edited draft", async () => {
      await note.fill("draft in progress");
      await page.getByRole("button", { name: "Revise tool" }).click();
      await expect(revision).toHaveText("Revision 2");
      await expect(note).toHaveValue("draft in progress");
      await expect(calls).toHaveText("0");
    });

    await test.step("Reject an invalid revision and keep the last valid view", async () => {
      await page.getByRole("button", { name: "Try broken revision" }).click();
      await expect(page.getByRole("alert")).toContainText("UNKNOWN_ACTION root.children[1].on.save.action");
      await expect(revision).toHaveText("Revision 2");
      await expect(note).toHaveValue("draft in progress");
      await expect(calls).toHaveText("0");
    });

    await test.step("Save the edited draft exactly once", async () => {
      await page.getByRole("button", { name: "Save inspection" }).click();
      await expect(calls).toHaveText("1");
      await expect(page.locator("#receipt")).toHaveText(renderer === "react" ? "trace-upload-probe" : "draft in progress");
    });
  });
}
