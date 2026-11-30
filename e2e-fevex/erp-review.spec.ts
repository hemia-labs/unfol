import { expect, test } from "@playwright/test";

const reviews = `${process.env.UNFOL_E2E_API}/unfol/erp-reviews`;

test("restores an edited draft and applies it once after explicit approval", async ({ page, request }) => {
  await page.goto("/?agent=sales-dashboard");
  await page.getByRole("link", { name: "Abrir simulación del ERP" }).click();
  await page.getByRole("checkbox", { name: /Simular pérdida/ }).check();
  await page.getByRole("button", { name: "Revisar pedidos pendientes" }).click();

  const chooser = page.getByLabel("Responsable de A-17");
  await expect(chooser).toHaveValue("luis");
  await expect(page.getByRole("combobox")).toHaveCount(3);
  const id = new URL(page.url()).searchParams.get("review");
  expect(id).toBeTruthy();
  const url = `${reviews}/${id}`;
  const read = async () => {
    const response = await request.get(url);
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const initial = await read();
  expect(initial).toMatchObject({ status: "pending", runStatus: "paused", generations: 1, revision: 0, erp: { writes: [], requests: [] } });
  expect(initial.spec.state.selections).toEqual([]);
  expect(initial.spec.root.children[0].bind.selections).toBe("state.selections");

  await chooser.selectOption("ana");
  await expect.poll(async () => (await read()).revision).toBe(1);
  await expect(page.getByRole("status")).toHaveText("Borrador guardado");
  await page.reload();
  await expect(chooser).toHaveValue("ana");
  await expect(page.getByRole("heading", { name: "Revisión pendiente" })).toBeVisible();

  const draft = await read();
  expect(draft).toMatchObject({ id, runId: initial.runId, status: "pending", runStatus: "paused", generations: 1, erp: { writes: [], requests: [] } });
  expect(draft.spec).toEqual(initial.spec);
  expect(draft.selections).toContainEqual({ orderId: "A-17", assigneeId: "ana", expectedVersion: 3 });
  expect(draft.erp.orders).toContainEqual({ orderId: "A-17", assigneeId: "luis", version: 3 });
  expect((await request.get(url, { headers: { authorization: "Bearer bob-token" } })).status()).toBe(404);
  expect((await request.post(`${process.env.UNFOL_E2E_API}/v1/workflows/unfol-erp-review/runs`, {
    data: { input: { reviewId: id } },
  })).status()).toBe(403);

  const decisionUrl = `${url}/decision`;
  const approved = { status: "confirmed", revision: draft.revision, selections: draft.selections };
  expect((await request.post(decisionUrl, { data: { ...approved, revision: 0 } })).status()).toBe(409);
  const firstDecision = page.waitForRequest(decisionUrl);
  await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
  await firstDecision;
  const repeated = await request.post(decisionUrl, { data: approved });
  expect(repeated.ok()).toBeTruthy();

  await expect(page.getByRole("heading", { name: "Revisión confirmada" })).toBeVisible();
  await expect(page.getByText("A-17 · Ana · Reasignado")).toBeVisible();
  await expect(page.getByText(/Resultado recuperado tras reintentar en el ERP: A-17/)).toBeVisible();
  const completed = await read();
  expect(completed).toMatchObject({ id, runId: initial.runId, status: "confirmed", runStatus: "completed", generations: 1 });
  expect(completed.outcome.assignments.filter((item: { status: string }) => item.status === "applied")).toEqual([
    { orderId: "A-17", assigneeId: "ana", expectedVersion: 3, version: 4, status: "applied" },
  ]);
  expect(completed.erp.writes).toEqual([{ key: `${id}:A-17`, orderId: "A-17", assigneeId: "ana", expectedVersion: 3, version: 4 }]);
  expect(completed.erp.requests.filter((item: { orderId: string }) => item.orderId === "A-17")).toEqual([
    {
      key: `${id}:A-17`, orderId: "A-17", assigneeId: "ana", expectedVersion: 3, attempts: 2,
      result: completed.outcome.assignments[0],
    },
  ]);
  expect(completed.erp.orders).toContainEqual({ orderId: "A-17", assigneeId: "ana", version: 4 });
  expect((await repeated.json()).outcome).toEqual(completed.outcome);
  await page.reload();
  await expect(page.getByText("A-17 · Ana · Reasignado")).toBeVisible();
  expect((await read()).erp).toEqual(completed.erp);
});

test("discards a restored draft with zero ERP writes", async ({ page, request }) => {
  await page.goto("/erp-review");
  await page.getByRole("button", { name: "Revisar pedidos pendientes" }).click();
  const chooser = page.getByLabel("Responsable de A-17");
  await expect(chooser).toHaveValue("luis");
  await chooser.selectOption("ana");
  const id = new URL(page.url()).searchParams.get("review");
  const read = async () => (await request.get(`${reviews}/${id}`)).json();
  await expect.poll(async () => (await read()).revision).toBe(1);
  await page.reload();
  await expect(chooser).toHaveValue("ana");
  await page.getByRole("button", { name: "Descartar revisión" }).click();
  await expect(page.getByRole("heading", { name: "Revisión descartada" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Revisión descartada" })).toBeVisible();
  const review = await read();
  expect(review).toMatchObject({
    status: "dismissed", runStatus: "completed", generations: 1,
    outcome: { status: "dismissed", assignments: [] }, erp: { writes: [], requests: [] },
  });
  expect(review.erp.orders).toContainEqual({ orderId: "A-17", assigneeId: "luis", version: 3 });
});

test("finishes with zero orders and skips view generation", async ({ page, request }) => {
  await page.goto("/erp-review");
  await page.getByRole("button", { name: "Probar sin pedidos pendientes" }).click();
  await expect(page.getByRole("heading", { name: "Sin pedidos pendientes" })).toBeVisible();
  const id = new URL(page.url()).searchParams.get("review");
  const review = await (await request.get(`${reviews}/${id}`)).json();
  expect(review).toMatchObject({
    status: "empty", runStatus: "completed", spec: null, generations: 0,
    outcome: { status: "empty", assignments: [] }, erp: { orders: [], writes: [], requests: [] },
  });
});
