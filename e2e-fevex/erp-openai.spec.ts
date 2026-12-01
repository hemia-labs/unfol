import { expect, test } from "@playwright/test";

const api = process.env.UNFOL_E2E_API;

test("the Unfol playground opens an OpenAI review and reuses it for another operator with the model offline", async ({ browser, page, request }) => {
  const playground = `${process.env.UNFOL_E2E_PLAYGROUND}/erp-review/`;
  const reviews = `${api}/unfol/erp-reviews`;
  const fixture = `${api}/unfol/test`;
  const counters = async () => (await request.get(fixture)).json();
  const before = await counters();

  await page.goto(playground);
  const created = page.waitForResponse(reviews);
  await page.getByRole("button", { name: "Review with OpenAI" }).click();
  const response = await created;
  expect(response.request().postDataJSON()).toMatchObject({ mode: "openai" });
  const { id } = await response.json();
  await expect(page).toHaveURL(playground + "?review=" + id);
  await page.reload();
  await expect(page.getByRole("button", { name: "Confirm reassignments" })).toBeVisible();
  const original = await (await request.get(`${reviews}/${id}`)).json();
  expect(original).toMatchObject({ agent: { provider: "openai", consulted: true }, generations: 1, runStatus: "paused" });
  expect((await counters()).erpModelCalls).toBeGreaterThan(before.erpModelCalls);

  await page.getByRole("button", { name: "Confirm reassignments" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Apply reassignments" }).click();
  await page.getByRole("button", { name: "Save as tool" }).click();
  const name = "OpenAI assignment review";
  await page.getByLabel("Tool name").fill(name);
  await page.getByRole("button", { name: "Publish tool" }).click();
  await expect(page.getByRole("status")).toContainText(`Tool saved: ${name}`);

  const baseline = await counters();
  const operator = await browser.newContext();
  try {
    expect((await request.patch(fixture, { data: { lock: true } })).ok()).toBeTruthy();
    const other = await operator.newPage();
    await other.goto(playground + "?operator=2");
    await other.getByRole("button", { name: `Run ${name}` }).click();
    await other.waitForURL(/review=/);
    const run = `${reviews}/${new URL(other.url()).searchParams.get("review")}`;
    const read = async () => (await operator.request.get(run, { headers: { authorization: "Bearer demo-operator-token" } })).json();
    const saved = await read();
    expect(saved.runId).not.toBe(original.runId);
    expect(saved.spec).toEqual(original.spec);
    const freshIds = saved.proposals.map(({ orderId }: { orderId: string }) => orderId);
    expect(freshIds).toEqual([expect.stringMatching(/^D-/), expect.stringMatching(/^E-/), expect.stringMatching(/^F-/)]);
    const pick = other.getByLabel(`Assignee for ${freshIds[0]}`);
    await pick.selectOption("ana");
    await expect(other.getByRole("status")).toHaveText("Draft saved");
    await other.reload();
    await expect(pick).toHaveValue("ana");
    await other.getByRole("button", { name: "Confirm reassignments" }).click();
    await other.getByRole("alertdialog").getByRole("button", { name: "Apply reassignments" }).click();
    await expect(other.getByRole("heading", { name: "Review confirmed" })).toBeVisible();
    expect(await read()).toMatchObject({ generations: 0, runStatus: "completed", erp: { writes: [{ orderId: freshIds[0], assigneeId: "ana" }] } });
    expect(await counters()).toMatchObject({ calls: baseline.calls, erpModelCalls: baseline.erpModelCalls });
  } finally {
    await request.patch(fixture, { data: { lock: false } });
    await operator.close();
  }
});

test("saves the reviewed filter and rule from the OpenAI path and executes both on fresh orders without the model", async ({ browser, page, request }) => {
  const modelCalls = async () => (await (await request.get(`${api}/unfol/test`)).json()).erpModelCalls;
  const baseline = await modelCalls();
  const prepare = { scope: "overdueToday", rule: "leastLoadedEligible" };
  await page.goto("/erp-review");
  await page.getByLabel("Filtro de pedidos").selectOption(prepare.scope);
  await page.getByLabel("Regla de reparto").selectOption(prepare.rule);
  await page.getByLabel("Instrucción para preparar la revisión").fill("Distribute the overdue orders.");
  await page.getByRole("button", { name: "Revisar con OpenAI" }).click();
  await page.waitForURL(/review=/);
  const id = new URL(page.url()).searchParams.get("review");
  const url = `${api}/unfol/erp-reviews/${id}`;
  const read = async () => (await request.get(url)).json();

  await page.reload();
  const picker = page.getByLabel("Responsable de A-17");
  await expect(picker).toHaveValue("ana");
  await expect(page.getByLabel("Responsable de C-31")).toHaveCount(0);
  expect(await read()).toMatchObject({
    agent: { provider: "openai", model: "erp-fixture", consulted: true },
    runStatus: "paused", generations: 1, prepare, erp: { writes: [] },
  });
  expect(await modelCalls()).toBe(baseline + 4);
  expect((await request.post(`${api}/v1/agents/unfol-erp-planner/runs`, {
    data: { input: "Start a review" },
  })).status()).toBe(403);

  await picker.selectOption("luis");
  await expect(page.getByText("Borrador guardado", { exact: true })).toBeVisible();
  await page.reload();
  await expect(picker).toHaveValue("luis");
  expect(await modelCalls()).toBe(baseline + 4);
  await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
  await expect(page.getByRole("heading", { name: "Verificación del agente" })).toBeVisible();
  const confirmed = await read();
  expect(confirmed.outcome.verification).toEqual({ status: "verified", summary: "Resultado del ERP verificado." });
  expect(confirmed.erp.writes).toMatchObject([{ orderId: "B-22", assigneeId: "luis" }]);
  expect(await modelCalls()).toBe(baseline + 6);

  const saveUrl = `${url}/save-as-tool`;
  const mismatch = await request.post(saveUrl, { data: { name: "Different settings", prepare: { ...prepare, scope: "pending" } } });
  expect(mismatch.status()).toBe(409);
  await page.getByRole("button", { name: "Guardar como herramienta" }).click();
  const definition = page.getByRole("form", { name: "Definición de la herramienta" });
  await expect(definition.getByText("Pedidos atrasados hoy", { exact: true })).toBeVisible();
  await expect(definition.getByText("Preferir al responsable elegible con menor carga", { exact: true })).toBeVisible();
  const name = "Overdue order review";
  await definition.getByLabel("Nombre de la herramienta").fill(name);
  const publish = page.waitForResponse(saveUrl);
  await definition.getByRole("button", { name: "Publicar herramienta" }).click();
  const tool = await (await publish).json();
  expect(tool).toMatchObject({ name, version: 1, definition: { prepare, view: { version: 1 } } });
  expect(JSON.stringify(tool)).not.toContain("A-17");

  const operator = await browser.newContext({ extraHTTPHeaders: { Authorization: "Bearer demo-operator-token" } });
  await request.patch(`${api}/unfol/test`, { data: { lock: true } });
  try {
    const toolUrl = `${api}/unfol/erp-tools/${tool.id}/runs`;
    expect((await operator.request.post(toolUrl, { data: { prepare: { ...prepare, scope: "pending" } } })).status()).toBe(400);
    const other = await operator.newPage();
    await other.goto("/erp-review");
    const launched = other.waitForResponse(toolUrl);
    await other.getByRole("button", { name: `Ejecutar ${name}` }).click();
    const saved = await (await launched).json();
    expect(saved).toMatchObject({ prepare, generations: 0, erp: { writes: [] } });
    expect(saved.spec).toEqual(confirmed.spec);
    expect(saved.proposals).toMatchObject([
      { orderId: expect.stringMatching(/^D-\d+$/), proposedAssigneeId: "ana" },
      { orderId: expect.stringMatching(/^F-\d+$/), proposedAssigneeId: "luis" },
    ]);
    expect(saved.erp.orders).toContainEqual(expect.objectContaining({ orderId: expect.stringMatching(/^E-\d+$/) }));
    await expect(other.getByRole("combobox")).toHaveCount(2);
    await expect(other.getByText("Pedidos atrasados hoy · Preferir al responsable elegible con menor carga")).toBeVisible();
    await other.getByRole("button", { name: "Confirmar reasignaciones" }).click();
    await expect(other.getByRole("heading", { name: "Revisión confirmada" })).toBeVisible();
    const completed = await (await operator.request.get(`${api}/unfol/erp-reviews/${saved.id}`)).json();
    expect(completed.erp.writes).toMatchObject([
      { orderId: saved.proposals[0].orderId, assigneeId: "ana" },
      { orderId: saved.proposals[1].orderId, assigneeId: "luis" },
    ]);
    expect(await modelCalls()).toBe(baseline + 6);
  } finally {
    await operator.close();
    await request.patch(`${api}/unfol/test`, { data: { lock: false } });
  }
});
