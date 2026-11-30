import { expect, test } from "@playwright/test";

const api = process.env.UNFOL_E2E_API;
const reviews = `${api}/unfol/erp-reviews`;
const tools = `${api}/unfol/erp-tools`;
const modelFixture = `${api}/unfol/test`;

test("saves a procedure and lets another operator run it on fresh orders with the models disconnected", async ({ browser, page, request }) => {
  await page.goto("/erp-review");
  await page.getByRole("button", { name: "Revisar pedidos pendientes" }).click();
  const choice = page.getByLabel("Responsable de A-17");
  await expect(choice).toHaveValue("luis");
  await choice.selectOption("ana");
  await expect(page.getByRole("status")).toHaveText("Borrador guardado");
  const originalId = new URL(page.url()).searchParams.get("review");
  expect(originalId).toBeTruthy();
  const originalUrl = `${reviews}/${originalId}`;
  await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
  await expect(page.getByText("A-17 · Ana · Reasignado")).toBeVisible();
  const original = await (await request.get(originalUrl)).json();
  expect(original).toMatchObject({ status: "confirmed", runStatus: "completed", generations: 1 });
  expect(original.erp.writes).toHaveLength(1);

  const name = "Reasignar pedidos de prueba";
  await page.getByRole("button", { name: "Guardar como herramienta" }).click();
  await expect(page.getByRole("form", { name: "Definición de la herramienta" }).getByText("Pedidos pendientes al iniciar", { exact: true })).toBeVisible();
  await expect(page.getByText(/exigir confirmación antes de reasignar/)).toBeVisible();
  await page.getByLabel("Nombre de la herramienta").fill(name);
  await page.getByRole("button", { name: "Publicar herramienta" }).click();
  await expect(page.getByRole("status")).toHaveText(`Herramienta guardada: ${name} · Versión 1`);
  const tool = (await (await request.get(tools)).json()).find((entry: { name: string }) => entry.name === name);
  expect(tool).toMatchObject({
    name, version: 1,
    definition: {
      view: { id: "assignment-review", version: 1 },
      prepare: { scope: "pending", rule: "preferCurrentEligible" },
      review: { requireApproval: true },
    },
  });
  expect(JSON.stringify(tool)).not.toContain(originalId);
  expect(JSON.stringify(tool)).not.toContain("A-17");
  const foreign = { authorization: "Bearer bob-token" };
  expect(await (await request.get(tools, { headers: foreign })).json()).toEqual([]);
  expect((await request.post(`${tools}/${tool.id}/runs`, { headers: foreign, data: {} })).status()).toBe(404);

  const initial = await (await request.get(modelFixture)).json();
  await request.patch(modelFixture, { data: { lock: true } });
  const second = await browser.newContext({ extraHTTPHeaders: { Authorization: "Bearer demo-operator-token" } });
  try {
    expect((await second.request.get(originalUrl)).status()).toBe(404);
    const otherPage = await second.newPage();
    await otherPage.goto(new URL("/?agent=sales-dashboard", page.url()).href);
    await otherPage.getByRole("link", { name: "Abrir simulación del ERP" }).click();
    await otherPage.getByRole("navigation", { name: "Herramientas guardadas" })
      .getByRole("button", { name: `Ejecutar ${name}` }).click();
    await otherPage.waitForURL(/review=/);
    const reviewId = new URL(otherPage.url()).searchParams.get("review");
    expect(reviewId).toBeTruthy();
    expect(reviewId).not.toBe(originalId);
    const runUrl = `${reviews}/${reviewId}`;
    const read = async () => {
      const response = await second.request.get(runUrl);
      expect(response.ok()).toBeTruthy();
      return response.json();
    };
    const opened = await read();
    expect(opened.runId).not.toBe(original.runId);
    expect(opened).toMatchObject({
      tool: { id: tool.id, name, version: 1 }, status: "pending", runStatus: "paused",
      generations: 0, erp: { writes: [], requests: [] },
    });
    expect(opened.spec).toEqual(original.spec);
    const proposals = opened.proposals as { orderId: string; expectedVersion: number }[];
    expect(proposals.map(({ orderId }) => orderId)).toEqual([
      expect.stringMatching(/^D-\d+$/), expect.stringMatching(/^E-\d+$/), expect.stringMatching(/^F-\d+$/),
    ]);
    const { orderId, expectedVersion } = proposals[0]!;
    const picker = otherPage.getByLabel(`Responsable de ${orderId}`);
    await expect(picker).toHaveValue("marta");
    await expect(otherPage.getByLabel("Responsable de A-17")).toHaveCount(0);
    expect((await request.get(runUrl)).status()).toBe(404);

    await picker.selectOption("ana");
    await expect(otherPage.getByRole("status")).toHaveText("Borrador guardado");
    await otherPage.reload();
    await expect(picker).toHaveValue("ana");
    const persisted = await read();
    expect(persisted).toMatchObject({ revision: 1, generations: 0, runStatus: "paused", erp: { writes: [] } });
    expect(persisted.selections).toContainEqual({ orderId, assigneeId: "ana", expectedVersion });

    const decisionUrl = `${runUrl}/decision`;
    const approval = { status: "confirmed", revision: persisted.revision, selections: persisted.selections };
    const clicked = otherPage.waitForRequest(decisionUrl);
    await otherPage.getByRole("button", { name: "Confirmar reasignaciones" }).click();
    await clicked;
    const repeated = await second.request.post(decisionUrl, { data: approval });
    expect(repeated.ok()).toBeTruthy();
    await expect(otherPage.getByText(`${orderId} · Ana · Reasignado`)).toBeVisible();
    const completed = await read();
    expect(completed).toMatchObject({ status: "confirmed", runStatus: "completed", generations: 0 });
    expect(completed.erp.writes).toEqual([
      { key: `${reviewId}:${orderId}`, orderId, assigneeId: "ana", expectedVersion, version: expectedVersion + 1 },
    ]);
    expect(completed.erp.requests.find((item: { orderId: string }) => item.orderId === orderId)).toMatchObject({ attempts: 2 });
    expect((await repeated.json()).outcome).toEqual(completed.outcome);
    await otherPage.reload();
    await expect(otherPage.getByText(`${orderId} · Ana · Reasignado`)).toBeVisible();
    expect((await read()).erp.writes).toEqual(completed.erp.writes);
    expect(await (await request.get(modelFixture)).json()).toMatchObject({ calls: initial.calls, erpModelCalls: initial.erpModelCalls });
  } finally {
    await second.close();
    await request.patch(modelFixture, { data: { lock: false } });
  }
});
