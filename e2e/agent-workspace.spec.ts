import { expect, test, type Page } from "@playwright/test";

const salesView = {
  id: "sales", schemaVersion: "1.2", state: { branch: "All branches", note: "" },
  queries: [{ query: "sales.monthlyByBranch", args: { branch: { from: "state.branch" } } }],
  root: { id: "root", type: "Stack", children: [
    { id: "analysis", type: "Section", props: { title: "Sales analysis" }, children: [
      { id: "branch", type: "Filter", props: { label: "Branch", options: ["All branches", "Centro", "Norte"] }, bind: { value: "state.branch" } },
      { id: "table", type: "Table", props: { label: "Monthly sales totals (MXN)", columns: ["month", "branch", "value"] }, bind: { rows: "data.sales.monthly" } },
    ] },
    { id: "notes", type: "Section", props: { title: "Review notes" }, children: [
      { id: "note", type: "TextField", props: { label: "Notes" }, bind: { value: "state.note" } },
    ] },
  ] },
};

// Replace inference at the HTTP boundary. The catalog, validation, runtime and UI run normally.
async function modelReplies(page: Page, ...answers: unknown[]) {
  const prompts: string[] = [];
  await page.route("**/api/agent/compose", async route => {
    const { prompt, schema } = route.request().postDataJSON();
    expect(prompt).toContain("sales.monthlyByBranch");
    expect(schema.$defs.node).toBeDefined();
    prompts.push(prompt);
    expect(answers.length).toBeGreaterThan(0);
    await route.fulfill({ json: answers.shift() });
  });
  return prompts;
}

test("renders the model proposal, inspects its source and filters without regenerating", async ({ page }) => {
  const prompts = await modelReplies(page, salesView);
  await page.goto("/agent/");
  await page.getByRole("button", { name: "Generate view" }).click();
  await page.getByRole("button", { name: "table · Table" }).click();
  const table = page.getByRole("table", { name: "Monthly sales totals (MXN)" });
  await expect(table.getByRole("row")).toHaveCount(5);
  await expect(table.getByRole("cell", { name: "4200" })).toBeVisible();
  await expect(table.getByRole("cell", { name: "4600" })).toBeVisible();
  await expect(page.locator("#binding-list")).toContainText("data.sales.monthly ← sales.monthlyByBranch");
  await page.getByRole("combobox", { name: "Branch", exact: true }).selectOption("Centro");
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(table.getByRole("cell", { name: "Norte" })).toHaveCount(0);
  await expect(page.locator("#revision")).toHaveText("Revision 0");
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("Compare monthly sales by branch");
});

test("shares a product ranking, then revises the query and blocks while preserving the branch", async ({ page }) => {
  const query = {
    name: "ranking", collection: "sales",
    filters: [{ field: "branch", op: "eq", value: { from: "state.branch" } }],
    groupBy: [{ field: "product", as: "label" }],
    measures: [{ op: "sum", field: "amount", as: "value" }],
    orderBy: [{ field: "value", direction: "desc" }],
    limit: 5,
  };
  const chart = { id: "chart", type: "BarChart", props: { label: "Ventas por producto", unit: "MXN" }, bind: { rows: "data.ranking" } };
  const table = { id: "table", type: "Table", props: { label: "Importes en MXN", columns: ["label", "value"] }, bind: { rows: "data.ranking" } };
  const monthly = {
    ...query, name: "monthly", groupBy: [{ field: "month", as: "label" }],
    filters: [...query.filters, { field: "amount", op: "gte", value: { from: "state.minimum" } }],
    orderBy: [{ field: "label", direction: "asc" }],
  };
  const prompts = await modelReplies(page, {
    id: "ranking", schemaVersion: "1.2", state: { branch: "Norte" }, queries: [query],
    root: { id: "root", type: "Stack", children: [
      { id: "branch", type: "Filter", props: { label: "Sucursal", options: ["Centro", "Norte"] }, bind: { value: "state.branch" } },
      chart, table,
    ] },
  }, {
    baseRevision: 0,
    state: { branch: "Norte", minimum: 0 },
    queries: [monthly],
    operations: [
      { op: "replace", id: "chart", node: { ...chart, props: { ...chart.props, label: "Ventas por mes" }, bind: { rows: "data.monthly" } } },
      { op: "replace", id: "table", node: { ...table, bind: { rows: "data.monthly" } } },
    ],
  }, {
    baseRevision: 1,
    queries: [{ ...monthly, measures: [{ op: "sum", field: "product", as: "value" }] }],
    operations: [{ op: "remove", id: "chart" }],
  });

  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto("/agent/");
  const prompt = page.getByLabel("Ask the agent");
  await prompt.fill("Muéstrame los cinco productos con más ventas en Norte, con una gráfica y una tabla; déjame cambiar de sucursal");
  await prompt.press("Enter");
  const view = page.locator("#view");
  const branch = view.getByRole("combobox", { name: "Sucursal", exact: true });
  const tableRows = view.locator("tbody tr");
  const bars = view.locator("figure li");

  async function expectTotals(labels: string[], amounts: string[]) {
    await expect(bars.locator("span:first-child")).toHaveText(labels);
    await expect(bars.locator(".unfol-number")).toHaveText(amounts.map(value => `${value} MXN`));
    await expect(tableRows.locator("td:first-child")).toHaveText(labels);
    await expect(tableRows.locator("td:last-child")).toHaveText(amounts);
  }

  await expect(branch).toHaveValue("Norte");
  await expectTotals(["Mesa", "Silla", "Lámpara", "Repisa", "Banco"], ["2900", "1800", "1500", "850", "750"]);
  await branch.focus();
  await expect(branch).toBeFocused();
  await branch.selectOption("Centro");
  await expect(branch).toHaveValue("Centro");
  await expectTotals(["Lámpara", "Silla", "Mesa", "Banco", "Espejo"], ["2800", "2100", "1400", "1300", "1000"]);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("One sale line");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({ width: 1280, height: 900 });

  await prompt.fill("ahora por mes");
  await prompt.press("Enter");
  await expect(page.locator("#revision")).toHaveText("Revision 1");
  await expect(branch).toHaveValue("Centro");
  await expectTotals(["2026-10", "2026-11"], ["4200", "5100"]);
  await expect(page.locator("#binding-list")).toContainText("data.monthly ← sales");
  expect(prompts).toHaveLength(2);

  await prompt.fill("Suma el producto y deja solo la tabla");
  await prompt.press("Enter");
  await expect(page.getByRole("alert")).toContainText('queries[0].measures[0].field: sum requires a numeric field, received "product"');
  await expect(page.locator("#revision")).toHaveText("Revision 1");
  await expectTotals(["2026-10", "2026-11"], ["4200", "5100"]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("#revision")).toHaveText("Revision 2");
  await expect(branch).toHaveValue("Centro");
  await expectTotals(["Lámpara", "Silla", "Mesa", "Banco", "Espejo"], ["2800", "2100", "1400", "1300", "1000"]);
  expect(prompts).toHaveLength(3);
});

test("moves a draft between sections by prompt and mouse and undoes edits", async ({ page }) => {
  const metric = { op: "add", parentId: "analysis", node: { id: "metric", type: "Metric", props: { label: "Total", unit: "MXN" }, bind: { value: "data.sales.total" } } };
  const prompts = await modelReplies(page, salesView,
    { baseRevision: 0, operations: [{ op: "move", id: "note", parentId: "analysis" }] },
    { baseRevision: 3, operations: [{ op: "replace", id: "note", node: { type: "TextField", props: { label: "Follow-up" }, bind: { value: "state.note" } } }] },
    { baseRevision: 4, operations: [metric] }, { baseRevision: 5, operations: [metric] });
  await page.goto("/agent/");
  await page.getByRole("button", { name: "Generate view" }).click();
  const analysis = page.getByRole("region", { name: "Sales analysis" });
  const notes = page.getByRole("region", { name: "Review notes" });
  const prompt = page.getByLabel("Ask the agent");
  const send = page.getByRole("button", { name: "Send edit" });
  await notes.getByLabel("Notes").fill("Check the November shipment");
  await prompt.fill("Pon mi borrador junto a las cifras");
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
  expect(prompts[1]).toContain("Pon mi borrador junto a las cifras");
  expect(prompts[1]).toContain("Current view:");
  expect(prompts[2]).toContain("Current revision: 3");
});

test("recovers from an unsupported prompt and supports keyboard editing on mobile", async ({ page }) => {
  await modelReplies(page, { ok: false, code: "MISSING_CAPABILITY", message: "The demo agent has access to monthly sales by branch." }, salesView);
  await page.setViewportSize({ width: 375, height: 840 });
  await page.goto("/agent/");
  const prompt = page.getByLabel("Ask the agent");
  await prompt.fill("List active users");
  await prompt.press("Enter");
  await expect(page.getByRole("status")).toHaveText("The demo agent has access to monthly sales by branch.");
  await expect(page.getByText("Generate a view to get started.")).toBeVisible();
  await prompt.fill("Compara Centro y Norte por mes");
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

test("keeps the last valid view when a model edit uses an unknown data field", async ({ page }) => {
  const summary = {
    schemaVersion: "1.2", id: "north", queries: [{ query: "sales.monthlyByBranch", args: { branch: "Norte" } }],
    root: { type: "Metric", id: "total", props: { label: "Norte", unit: "MXN" }, bind: { value: "data.sales.total" } },
  };
  const prompts = await modelReplies(page, summary, {
    baseRevision: 0, operations: [{ op: "replace", id: "total", node: { ...summary.root, bind: { value: "data.sales.unknown" } } }],
  });
  await page.goto("/agent/");
  const prompt = page.getByLabel("Ask the agent");
  await prompt.fill("Sólo el total de Norte");
  await prompt.press("Enter");
  await expect(page.locator("#view")).toHaveText(/Norte.*8300 MXN/);
  await expect(page.locator("#view table")).toHaveCount(0);
  await prompt.fill("Usa el margen");
  await prompt.press("Enter");
  await expect(page.getByRole("alert")).toContainText("data.sales.unknown");
  await expect(page.locator("#revision")).toHaveText("Revision 0");
  await expect(page.locator("#view")).toContainText("8300 MXN");
  expect(prompts).toHaveLength(2);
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
