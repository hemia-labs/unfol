import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";

const api = process.env.UNFOL_E2E_API;
const reviews = `${api}/unfol/erp-reviews`;
const tools = `${api}/unfol/erp-tools`;

function changeErp(sql: string, value: string) {
  const db = new DatabaseSync(join(process.env.UNFOL_E2E_DIR!, "mock-erp.sqlite"));
  try {
    expect(db.prepare(sql).run(value).changes).toBe(1);
  } finally {
    db.close();
  }
}

test("keeps successful approvals and reviews only the order that changed in the ERP", async ({ page, request }) => {
  const modelCalls = async () => (await (await request.get(`${api}/unfol/test`)).json()).erpModelCalls;
  const baseline = await modelCalls();
  await page.goto("/erp-review");
  await page.getByRole("button", { name: "Revisar pedidos pendientes" }).click();
  await page.getByLabel("Responsable de A-17").selectOption("ana");
  await page.getByLabel("Responsable de B-22").selectOption("luis");
  await expect(page.getByRole("status")).toHaveText("Borrador guardado");
  const sourceId = new URL(page.url()).searchParams.get("review");
  changeErp("UPDATE orders SET version = version + 1 WHERE scope = ? AND order_id = 'B-22'", sourceId!);

  await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
  await expect(page.getByRole("heading", { name: "Revisión con pedidos en conflicto" })).toBeVisible();
  await expect(page.getByText("A-17 · Ana · Reasignado")).toBeVisible();
  await expect(page.getByText("B-22 · Cambió en el ERP · Responsable actual Marta · Versión 3")).toBeVisible();
  const read = async (id: string | null) => (await request.get(`${reviews}/${id}`)).json();
  const source = await read(sourceId);
  expect(source.erp.writes).toMatchObject([{ orderId: "A-17", assigneeId: "ana", version: 4 }]);
  expect(source.outcome.assignments).toContainEqual({
    orderId: "B-22", assigneeId: "luis", expectedVersion: 2, status: "conflict", version: 3,
  });

  const retryUrl = `${reviews}/${sourceId}/retry-conflicts`;
  expect((await request.post(retryUrl, { headers: { Authorization: "Bearer demo-operator-token" } })).status()).toBe(404);
  const response = page.waitForResponse(retryUrl);
  await page.getByRole("button", { name: "Revisar pedidos en conflicto" }).click();
  const initial = await (await response).json();
  await expect(page.getByRole("combobox")).toHaveCount(1);
  const picker = page.getByLabel("Responsable de B-22");
  await expect(picker).toHaveValue("marta");
  expect(initial.id).not.toBe(sourceId);
  expect(initial.retryOf).toBe(sourceId);
  expect(initial.spec).toEqual(source.spec);
  expect(initial.generations).toBe(0);
  expect(initial.erp.writes).toEqual([]);
  expect(initial.proposals).toMatchObject([{ orderId: "B-22", expectedVersion: 3 }]);
  expect((await (await request.post(retryUrl)).json()).id).toBe(initial.id);

  await picker.selectOption("luis");
  await expect(page.getByRole("status")).toHaveText("Borrador guardado");
  await page.reload();
  await expect(picker).toHaveValue("luis");
  await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
  await expect(page.getByText("B-22 · Luis · Reasignado")).toBeVisible();
  expect((await read(initial.id)).erp.writes).toMatchObject([{ orderId: "B-22", assigneeId: "luis", version: 4 }]);
  const original = await read(sourceId);
  expect(original.erp.writes).toEqual(source.erp.writes);
  expect(original.erp.orders).toContainEqual({ orderId: "B-22", assigneeId: "luis", version: 4 });
  expect(await modelCalls()).toBe(baseline);
});

test("a saved tool checks the operator's current permission before accepting approval", async ({ browser, request }) => {
  const source = await (await request.post(reviews, { data: {} })).json();
  const sourceApproval = await request.post(`${reviews}/${source.id}/decision`, {
    data: { status: "confirmed", revision: source.revision, selections: source.selections },
  });
  expect(sourceApproval.ok()).toBeTruthy();
  const { id: toolId } = await (await request.post(`${reviews}/${source.id}/save-as-tool`, {
    data: { name: "Review with active permission" },
  })).json();

  const operator = await browser.newContext({ extraHTTPHeaders: { Authorization: "Bearer demo-operator-token" } });
  const owner = JSON.stringify(["demo", "demo-operator"]);
  try {
    const launch = await operator.request.post(`${tools}/${toolId}/runs`, { data: {} });
    expect(launch.ok()).toBeTruthy();
    const opened = await launch.json();
    const { orderId } = opened.proposals[0];
    const page = await operator.newPage();
    await page.goto(`/erp-review?review=${opened.id}`);
    const picker = page.getByLabel(`Responsable de ${orderId}`);
    await picker.selectOption("ana");
    await expect(page.getByRole("status")).toHaveText("Borrador guardado");

    changeErp("INSERT INTO blocked_erp_operators (owner) VALUES (?)", owner);
    try {
      const reopened = await operator.request.post(`${tools}/${toolId}/runs`, { data: {} });
      expect(reopened.ok()).toBeTruthy();
      const fresh = await reopened.json();
      const deniedWrite = await operator.request.post(`${reviews}/${fresh.id}/decision`, {
        data: { status: "confirmed", revision: fresh.revision, selections: fresh.selections },
      });
      expect(deniedWrite.status()).toBe(403);
      const snapshot = await (await operator.request.get(`${reviews}/${fresh.id}`)).json();
      expect(snapshot.erp.writes).toEqual([]);
      const denied = page.waitForResponse(`${reviews}/${opened.id}/decision`);
      await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
      expect((await denied).status()).toBe(403);
      await expect(page.getByRole("region", { name: "Revisión de pedidos" }).getByRole("alert"))
        .toHaveText(/Tu permiso para reasignar pedidos ya no está vigente/);
      const pending = await (await operator.request.get(`${reviews}/${opened.id}`)).json();
      expect(pending).toMatchObject({ runStatus: "paused", status: "pending", revision: 1, erp: { writes: [], requests: [] } });
      await page.reload();
      await expect(picker).toHaveValue("ana");
    } finally {
      changeErp("DELETE FROM blocked_erp_operators WHERE owner = ?", owner);
    }

    await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
    await expect(page.getByText(`${orderId} · Ana · Reasignado`)).toBeVisible();
    const applied = await (await operator.request.get(`${reviews}/${opened.id}`)).json();
    expect(applied.erp.writes).toMatchObject([{ orderId, assigneeId: "ana" }]);
  } finally {
    await operator.close();
  }
});
