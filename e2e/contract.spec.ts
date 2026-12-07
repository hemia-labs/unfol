import { expect, test } from "@playwright/test";

for (const renderer of ["dom", "react"]) {
  const fixture = `/tests/contract.html?${renderer}`;

  test(`${renderer} renders the shared contract and dispatches its action`, async ({ page }) => {
    await page.goto(fixture);
    await expect(page.locator("#generator")).toHaveText("maintenance/1");
    const readings = page.getByLabel("Inspection readings");
    await expect(readings).toHaveText("pressure 18");
    await page.getByRole("button", { name: "Patch readings" }).click();
    await expect(readings).toHaveText("pressure 19");
    await page.getByRole("button", { name: "Approve inspection" }).click();
    await expect(page.getByRole("status", { name: "Action input" })).toHaveText('{"equipment":"pump-43"}');
    await expect(page.locator("#view [role=status]")).toHaveText("success");
  });

  for (const [variant, diagnostic, path] of [
    ["badField", "INVALID_PROP", "root.props.fields"],
    ["badEvent", "UNKNOWN_ACTION", "root.on.approve.action"],
    ["badArgument", "INVALID_ARGUMENT", "root.on.approve.args.equipment"],
  ]) {
    test(`${renderer} rejects the same ${variant} spec as the Generator`, async ({ page }) => {
      await page.goto(`${fixture}&${variant}`);
      await expect(page.locator("#generator")).toContainText(path!);
      await expect(page.getByRole("alert")).toHaveText(`${diagnostic} ${path}`);
      await expect(page.getByRole("button", { name: "Approve inspection" })).toHaveCount(0);
    });
  }

  test(`${renderer} preserves the accepted data after a contract-invalid patch`, async ({ page }) => {
    await page.goto(`${fixture}&badPatch`);
    await expect(page.getByLabel("Inspection readings")).toHaveText("pressure 18");
    await page.getByRole("button", { name: "Patch readings" }).click();
    await expect(page.getByRole("alert")).toHaveText("INVALID_PROP root.props.fields");
    await expect(page.getByLabel("Inspection readings")).toHaveText("pressure 18");
    await page.getByRole("button", { name: "Approve inspection" }).click();
    await expect(page.locator("#view [role=status]")).toHaveText("success");
  });

  test(`${renderer} checks data-bound field names that the Generator cannot know`, async ({ page }) => {
    await page.goto(`${fixture}&dataFields`);
    await expect(page.locator("#generator")).toHaveText("maintenance/1");
    const readings = page.getByLabel("Inspection readings");
    await expect(readings).toHaveText("pressure 18");
    await page.getByRole("button", { name: "Patch readings" }).click();
    await expect(page.getByRole("alert")).toHaveText("INVALID_PROP root.bind.fields");
    await expect(readings).toHaveText("pressure 18");
  });

  test(`${renderer} rejects an invalid row before updating its siblings`, async ({ page }) => {
    await page.goto(`${fixture}&repeat`);
    const readings = page.getByLabel("Inspection readings");
    await expect(readings).toHaveText(["pressure 18", "pressure 19"]);
    await page.getByRole("button", { name: "Patch readings" }).click();
    await expect(page.getByRole("alert")).toContainText("INVALID_PROP root.repeat");
    await expect(readings).toHaveText(["pressure 18", "pressure 19"]);
    await page.getByRole("button", { name: "Approve inspection" }).nth(1).click();
    await expect(page.locator("#receipt")).toHaveText('{"equipment":"pump-43"}');
    await expect(page.locator("#view [role=status]")).toHaveText(["idle", "success"]);
  });

  test(`${renderer} reports an invalid action result as an error`, async ({ page }) => {
    await page.goto(`${fixture}&badResult`);
    await page.getByRole("button", { name: "Approve inspection" }).click();
    await expect(page.locator("#receipt")).toHaveText('{"equipment":"pump-42"}');
    await expect(page.locator("#view [role=status]")).toHaveText("error");
    await expect(page.getByRole("alert")).toHaveText("INVALID_ACTION_RESULT root.on.approve.result");
  });
}
