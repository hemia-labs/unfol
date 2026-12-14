import { expect, test } from "@playwright/test";

for (const renderer of ["dom", "react"]) {
  const fixture = `/tests/responsive-layout.html?${renderer}`;

  test(`${renderer}: adapts to the container and keeps the field selection and focus`, async ({ page }) => {
    await page.goto(fixture);
    const view = page.locator("#view");
    const table = view.getByRole("table", { name: "Observations" });
    const summaries = view.locator(".summary");
    const headers = table.getByRole("columnheader");
    await expect(page.locator("#generation")).toHaveText("1");
    await expect(headers).toHaveText(["Reading", "Alpha", "Beta"]);
    await expect(table.getByRole("rowheader")).toHaveText(["Reading 1", "Reading 2"]);
    await expect(table.getByRole("cell")).toHaveText(["14", "28", "16", "32"]);
    const first = (await summaries.nth(0).boundingBox())!;
    const second = (await summaries.nth(1).boundingBox())!;
    const wide = (await table.boundingBox())!;
    expect(first.y).toBe(second.y);
    expect(first.width).toBe(second.width);
    expect(first.x).toBe(wide.x);
    expect(second.x + second.width).toBeCloseTo(wide.x + wide.width, 0);

    const beta = view.getByRole("checkbox", { name: "Beta" });
    await beta.focus();
    await view.evaluate(element => { element.style.inlineSize = "320px"; });
    await expect(beta).toBeFocused();
    await expect(beta).toBeChecked();
    await expect(headers).toHaveText(["Reading", "Alpha", "Beta"]);
    await expect(table.getByRole("cell")).toHaveText(["14", "28", "16", "32"]);
    expect((await summaries.nth(1).boundingBox())!.y).toBeGreaterThan((await summaries.nth(0).boundingBox())!.y);
    expect(await view.evaluate(element => element.scrollWidth)).toBe(320);
    expect(await table.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await beta.press("Space");
    await expect(headers).toHaveText(["Reading", "Alpha"]);
    await view.evaluate(element => { element.style.inlineSize = "720px"; });
    await expect(beta).toBeFocused();
    await expect(beta).not.toBeChecked();
    await expect(headers).toHaveText(["Reading", "Alpha"]);
    await expect(page.locator("#generation")).toHaveText("1");
  });

  test(`${renderer}: sends a concrete width diagnostic to the provider once`, async ({ page }) => {
    await page.goto(`${fixture}&repair`);
    const report = page.locator("#generation");
    await expect(report).toHaveText("2");
    expect(JSON.parse((await report.getAttribute("data-repair"))!)).toEqual([{
      code: "INSUFFICIENT_WIDTH", nodeId: "comparison", actualWidth: expect.any(Number),
      containerWidth: 720, requiredWidth: 480,
    }]);
    expect((await page.getByRole("table").boundingBox())!.width).toBe(720);
  });

  test(`${renderer}: revises a named section without replacing its contents`, async ({ page }) => {
    await page.goto(fixture);
    const section = page.getByRole("region", { name: "Compare observations" });
    await expect(section.locator(":scope > :first-child")).toHaveRole("heading");
    await expect(section.getByRole("heading", { level: 2 })).toHaveText("Compare observations");
    const beta = page.getByRole("checkbox", { name: "Beta" });
    await beta.focus();
    await beta.press("Space");
    await page.evaluate(() => document.dispatchEvent(new Event("retitle")));
    const revised = page.getByRole("region", { name: "Selected observations" });
    await expect(revised.getByRole("heading", { level: 2 })).toHaveText("Selected observations");
    await expect(revised.getByRole("columnheader")).toHaveText(["Reading", "Alpha"]);
    await expect(beta).toBeFocused();
    await expect(beta).not.toBeChecked();
  });
}
