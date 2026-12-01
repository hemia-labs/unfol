import { expect, test } from "@playwright/test";

const api = process.env.UNFOL_E2E_API;
const playground = `${process.env.UNFOL_E2E_PLAYGROUND}/revision-erp/`;
const reviews = `${api}/unfol/erp-reviews`;
const tools = `${api}/unfol/erp-tools`;
const modelFixture = `${api}/unfol/test`;

test("saves a procedure and lets another operator run it on fresh orders with the models disconnected", async ({ browser, page, request }) => {
  await page.goto(playground);
  await expect(page.getByRole("link", { name: "Operador 1" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Revisar pedidos pendientes" }).click();
  await expect(page.locator('[data-renderer="unfol-react-zuno"]').getByRole("table", { name: "Asignaciones propuestas" })).toBeVisible();
  const choice = page.getByLabel("Responsable de A-17");
  await expect(choice).toHaveValue("luis");
  await choice.selectOption("ana");
  await expect(page.getByRole("status")).toHaveText("Borrador guardado");
  const originalId = new URL(page.url()).searchParams.get("review");
  expect(originalId).toBeTruthy();
  const originalUrl = `${reviews}/${originalId}`;
  await test.step("a recorded decision can recover its ERP outcome", async () => {
    await page.route(`${originalUrl}/decision`, async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      const result = await response.json();
      await route.fulfill({ response, json: { ...result, runStatus: "running", outcome: undefined } });
    }, { times: 1 });
    await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Aplicar reasignaciones" }).click();
    await expect(page.getByRole("heading", { name: "Decisión registrada" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Guardar como herramienta" })).toHaveCount(0);
    await page.getByRole("button", { name: "Verificar resultado" }).click();
    await expect(page.getByText("A-17 · Ana · Reasignado")).toBeVisible();
  });
  const original = await (await request.get(originalUrl)).json();
  expect(original).toMatchObject({ status: "confirmed", runStatus: "completed", generations: 1 });
  expect(original.erp.writes).toHaveLength(1);

  const name = "Reasignar pedidos de prueba";
  await page.getByRole("button", { name: "Guardar como herramienta" }).click();
  await expect(page.getByRole("form", { name: "Definición de la herramienta" }).getByText(/pedirá confirmación/)).toBeVisible();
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
  expect((await request.patch(modelFixture, { data: { lock: true } })).ok()).toBeTruthy();
  const second = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const operatorHeaders = { authorization: "Bearer demo-operator-token" };
  try {
    expect((await second.request.get(originalUrl, { headers: operatorHeaders })).status()).toBe(404);
    const otherPage = await second.newPage();
    await otherPage.goto(playground);
    await otherPage.getByRole("link", { name: "Operador 2" }).click();
    await expect(otherPage.getByRole("link", { name: "Operador 2" })).toHaveAttribute("aria-current", "page");
    await otherPage.getByRole("navigation", { name: "Herramientas guardadas" })
      .getByRole("button", { name: `Ejecutar ${name}` }).click();
    await otherPage.waitForURL(/review=/);
    const reviewId = new URL(otherPage.url()).searchParams.get("review");
    expect(reviewId).toBeTruthy();
    expect(reviewId).not.toBe(originalId);
    const runUrl = `${reviews}/${reviewId}`;
    const read = async () => {
      const response = await second.request.get(runUrl, { headers: operatorHeaders });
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
    expect(await otherPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(otherPage.getByLabel("Responsable de A-17")).toHaveCount(0);
    expect((await request.get(runUrl)).status()).toBe(404);

    await test.step("rapid edits send the current request and only the latest queued draft", async () => {
      let releaseDraft!: () => void;
      const delayedDraft = new Promise<void>((resolve) => { releaseDraft = resolve; });
      await otherPage.route(runUrl, async (route) => {
        await delayedDraft;
        await route.continue();
      }, { times: 1 });
      const firstPatch = otherPage.waitForRequest((request) => request.url() === runUrl && request.method() === "PATCH");
      try {
        await picker.selectOption("ana");
        await firstPatch;
        const nextPicker = otherPage.getByLabel(/^Responsable de E-/);
        await nextPicker.selectOption("marta");
        await nextPicker.selectOption("luis");
        await expect(otherPage.getByRole("status")).toHaveText("Guardando borrador…");
      } finally {
        releaseDraft();
      }
      await expect(otherPage.getByRole("status")).toHaveText("Borrador guardado");
    });
    await otherPage.reload();
    await expect(picker).toHaveValue("ana");
    const persisted = await read();
    expect(persisted).toMatchObject({ revision: 2, generations: 0, runStatus: "paused", erp: { writes: [] } });
    expect(persisted.selections).toContainEqual({ orderId, assigneeId: "ana", expectedVersion });

    const decisionUrl = `${runUrl}/decision`;
    const approval = { status: "confirmed", revision: persisted.revision, selections: persisted.selections };
    await test.step("a rejected confirmation preserves the draft and can be retried", async () => {
      let rejectConfirmation!: () => void;
      const rejection = new Promise<void>((resolve) => { rejectConfirmation = resolve; });
      await otherPage.route(decisionUrl, async (route) => {
        await rejection;
        await route.fulfill({
          status: 503,
          headers: { "access-control-allow-origin": "*" },
          json: { message: "El ERP no pudo confirmar. Intenta de nuevo." },
        });
      }, { times: 1 });
      const trigger = otherPage.getByRole("button", { name: "Confirmar reasignaciones" });
      const dialog = otherPage.getByRole("alertdialog");
      await trigger.click();
      await expect(dialog).toBeVisible();
      expect((await read()).erp.writes).toEqual([]);
      try {
        await dialog.getByRole("button", { name: "Aplicar reasignaciones" }).click();
        await expect(dialog.getByRole("button", { name: "Aplicando…" })).toBeDisabled();
        await expect(dialog.getByRole("button", { name: "Volver al borrador" })).toBeDisabled();
      } finally {
        rejectConfirmation();
      }
      await expect(dialog.getByRole("alert")).toHaveText("El ERP no pudo confirmar. Intenta de nuevo.");
      expect(await read()).toMatchObject({
        status: "pending", revision: persisted.revision, selections: persisted.selections, erp: { writes: [] },
      });
      await dialog.getByRole("button", { name: "Volver al borrador" }).click();
      await expect(trigger).toBeFocused();
      await expect(picker).toHaveValue("ana");
      await otherPage.reload();
      await expect(picker).toHaveValue("ana");
    });

    await otherPage.getByRole("button", { name: "Confirmar reasignaciones" }).click();
    await otherPage.getByRole("alertdialog").getByRole("button", { name: "Aplicar reasignaciones" }).click();
    await expect(otherPage.getByText(`${orderId} · Ana · Reasignado`)).toBeVisible();
    const repeated = await second.request.post(decisionUrl, { headers: operatorHeaders, data: approval });
    expect(repeated.ok()).toBeTruthy();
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
