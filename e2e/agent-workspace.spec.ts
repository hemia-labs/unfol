import { expect, test } from "@playwright/test";

test("shows results progressively, inspects their source, and filters without regenerating", async ({ page }) => {
  await page.goto("/agent/");
  await page.getByRole("button", { name: "Generate view" }).click();
  await expect(page.locator("#preview figcaption")).toHaveText("Monthly sales by branch");
  await expect(page.locator("#preview table")).toHaveCount(0);
  const table = page.getByRole("table", { name: "Monthly sales totals (MXN)" });
  await expect(table.getByRole("row")).toHaveCount(5);
  await expect(table.getByRole("cell", { name: "4200" })).toBeVisible();
  await expect(table.getByRole("cell", { name: "4600" })).toBeVisible();
  await expect(page.locator("#binding-list")).toContainText("data.sales.monthly ← sales.monthlyByBranch");
  await page.getByRole("combobox", { name: "Branch", exact: true }).selectOption("Centro");
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(table.getByRole("cell", { name: "Norte" })).toHaveCount(0);
  await expect(page.locator("#revision")).toHaveText("Revision 0");
});

test("moves a draft between sections by prompt and mouse and undoes edits", async ({ page }) => {
  await page.goto("/agent/");
  await page.getByRole("button", { name: "Generate view" }).click();
  const analysis = page.getByRole("region", { name: "Sales analysis" });
  const notes = page.getByRole("region", { name: "Review notes" });
  const prompt = page.getByLabel("Ask the agent");
  const send = page.getByRole("button", { name: "Send edit" });
  await notes.getByLabel("Notes").fill("Check the November shipment");
  await prompt.fill("Move notes to analysis");
  await send.click();
  await expect(analysis.getByLabel("Notes")).toHaveValue("Check the November shipment");
  await expect(notes.getByLabel("Notes")).toHaveCount(0);

  await page.getByRole("button", { name: "note · TextField" }).dragTo(page.getByRole("button", { name: "notes · Section" }));
  await expect(notes.getByLabel("Notes")).toHaveValue("Check the November shipment");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(analysis.getByLabel("Notes")).toHaveValue("Check the November shipment");

  await prompt.fill("Rename notes to Follow-up");
  await send.click();
  await expect(analysis.getByLabel("Follow-up")).toHaveValue("Check the November shipment");
  await prompt.fill("Add a metric to analysis");
  await send.click();
  await expect(analysis.getByText("17600 MXN")).toBeVisible();
  await send.click();
  await expect(page.getByRole("alert")).toContainText('Duplicate block ID "metric"');
  await expect(page.locator("#revision")).toHaveText("Revision 5");
  await expect(analysis.getByText("17600 MXN")).toHaveCount(1);
});

test("recovers from an unsupported prompt and supports keyboard editing on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 });
  await page.goto("/agent/");
  const prompt = page.getByLabel("Ask the agent");
  await prompt.fill("List active users");
  await prompt.press("Enter");
  await expect(page.getByRole("status")).toHaveText("The demo agent has access to monthly sales by branch.");
  await expect(page.getByText("Generate a view to get started.")).toBeVisible();
  await prompt.fill("Compara las ventas mensuales por sucursal");
  await prompt.press("Enter");
  const block = page.getByRole("button", { name: "note · TextField" });
  await block.press("Enter");
  await expect(page.getByRole("button", { name: "note · TextField" })).toBeFocused();
  await expect(page.locator("#binding-list")).toContainText("state.note");
  await page.getByLabel("Move selected block to").selectOption("analysis");
  await page.getByRole("button", { name: "Move", exact: true }).press("Enter");
  await expect(page.getByRole("region", { name: "Sales analysis" }).getByLabel("Notes")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("uses new query results in previews and host-defined containers for moves", async ({ page }) => {
  // Boot the same workspace with the observatory host in place of the sales demo.
  await page.route("**/src/agent-sales.ts*", route => route.fulfill({
    contentType: "application/javascript", body: 'import "/tests/agent-observatory.ts";',
  }));
  await page.goto("/agent/");
  await page.getByLabel("Ask the agent").fill("Prepare an observing log");
  await page.getByRole("button", { name: "Generate view" }).click();
  const preview = page.locator("#preview");
  await expect(preview.getByText("Vega")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("advance-observation")));
  await expect(preview.getByText("62 °")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("advance-observation")));
  const blocks = page.getByRole("list", { name: "Blocks" });
  await blocks.getByRole("button", { name: "reading · Metric" }).click();
  await expect(page.locator("#binding-list")).toContainText("data.altitude ← sky.altitude");

  const field = page.getByLabel("Observer notes");
  await field.fill("Observe at dusk");
  const notes = blocks.getByRole("button", { name: "notes · TextField" });
  await notes.dragTo(blocks.getByRole("button", { name: "panel · ObservatoryPanel" }));
  const panel = page.getByRole("region", { name: "Observation log" });
  await expect(panel.getByLabel("Observer notes")).toHaveValue("Observe at dusk");
  const destination = page.getByLabel("Move selected block to");
  await notes.press("Enter");
  await destination.selectOption("log");
  await page.getByRole("button", { name: "Move", exact: true }).press("Enter");
  await expect(panel.getByLabel("Observer notes")).toHaveCount(0);
  await expect(field).toHaveValue("Observe at dusk");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(panel.getByLabel("Observer notes")).toHaveValue("Observe at dusk");

  await blocks.getByRole("button", { name: "layout · Grid" }).click();
  for (const id of ["layout", "panel", "row"]) {
    await expect(destination.locator(`option[value="${id}"]`)).toHaveCount(0);
  }
  const row = blocks.getByRole("button", { name: "row · Grid" });
  await expect(row).toHaveJSProperty("draggable", false);
  await row.click();
  await expect(destination).toBeHidden();
});
