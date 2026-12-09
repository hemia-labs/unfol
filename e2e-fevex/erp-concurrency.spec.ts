import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";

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

function execErp(sql: string, ...values: string[]) {
  const db = new DatabaseSync(join(process.env.UNFOL_E2E_DIR!, "mock-erp.sqlite"));
  try {
    if (values.length) db.prepare(sql).run(...values);
    else db.exec(sql);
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

test("a shared saved tool isolates operators and preserves the draft after permission revocation", async ({ browser, page, request }) => {
  const created = await request.post(reviews, { data: {} });
  await expect(created).toBeOK();
  const source = await created.json();
  const sourceApproval = await request.post(`${reviews}/${source.id}/decision`, {
    data: { status: "confirmed", revision: source.revision, selections: source.selections },
  });
  await expect(sourceApproval).toBeOK();
  const name = `Review with active permission ${crypto.randomUUID()}`;
  const saved = await request.post(`${reviews}/${source.id}/save-as-tool`, { data: { name } });
  await expect(saved).toBeOK();
  const { id: toolId } = await saved.json();

  async function openTool(operatorPage: Page) {
    await operatorPage.goto("/erp-review");
    const launchUrl = `${tools}/${toolId}/runs`;
    const launch = operatorPage.waitForResponse(response => response.url() === launchUrl && response.request().method() === "POST");
    await operatorPage.getByRole("navigation", { name: "Herramientas guardadas" })
      .getByRole("button", { name: `Ejecutar ${name}`, exact: true }).click();
    const response = await launch;
    expect(response.ok()).toBe(true);
    const opened = await response.json();
    expect(opened).toMatchObject({ tool: { id: toolId, name, version: 1 }, generations: 0 });
    return opened;
  }

  const orderIds = (orders: { orderId: string }[]) => orders.map(({ orderId }) => orderId);

  const operator = await browser.newContext({ extraHTTPHeaders: { Authorization: "Bearer demo-operator-token" } });
  const owner = JSON.stringify(["demo", "demo-operator"]);
  try {
    const revokedPage = await operator.newPage();
    const { active, opened } = await test.step("both operators open the same tool with separate orders", async () => {
      const active = await openTool(page);
      const opened = await openTool(revokedPage);
      const activeOrders = orderIds(active.proposals);
      const openedOrders = orderIds(opened.proposals);
      expect(opened.id).not.toBe(active.id);
      expect(opened.runId).not.toBe(active.runId);
      expect(activeOrders).toHaveLength(3);
      expect(openedOrders).toHaveLength(3);
      expect(orderIds(active.erp.orders)).toEqual(activeOrders);
      expect(orderIds(opened.erp.orders)).toEqual(openedOrders);
      await expect(page.getByRole("combobox")).toHaveCount(activeOrders.length);
      await expect(revokedPage.getByRole("combobox")).toHaveCount(openedOrders.length);
      for (const id of activeOrders) {
        await expect(page.getByLabel(`Responsable de ${id}`, { exact: true })).toBeVisible();
        await expect(revokedPage.getByLabel(`Responsable de ${id}`, { exact: true })).toHaveCount(0);
      }
      for (const id of openedOrders) {
        await expect(revokedPage.getByLabel(`Responsable de ${id}`, { exact: true })).toBeVisible();
        await expect(page.getByLabel(`Responsable de ${id}`, { exact: true })).toHaveCount(0);
      }
      expect((await request.get(`${reviews}/${opened.id}`)).status()).toBe(404);
      expect((await operator.request.get(`${reviews}/${active.id}`)).status()).toBe(404);
      expect((await request.patch(`${reviews}/${opened.id}`, {
        data: { revision: opened.revision, selections: opened.selections },
      })).status()).toBe(404);
      expect((await request.post(`${reviews}/${opened.id}/decision`, {
        data: { revision: opened.revision, status: "confirmed", selections: opened.selections },
      })).status()).toBe(404);
      expect((await operator.request.patch(`${reviews}/${active.id}`, {
        data: { revision: active.revision, selections: active.selections },
      })).status()).toBe(404);
      expect((await operator.request.post(`${reviews}/${active.id}/decision`, {
        data: { revision: active.revision, status: "confirmed", selections: active.selections },
      })).status()).toBe(404);
      return { active, opened };
    });

    const { orderId } = opened.proposals[0];
    const reviewUrl = `${reviews}/${opened.id}`;
    const picker = revokedPage.getByLabel(`Responsable de ${orderId}`, { exact: true });
    await expect(picker).toHaveValue("marta");
    await picker.selectOption("ana");
    await expect(revokedPage.getByRole("status")).toHaveText("Borrador guardado");
    const draftResponse = await operator.request.get(reviewUrl);
    await expect(draftResponse).toBeOK();
    const draft = await draftResponse.json();
    expect(draft.selections).toContainEqual({ orderId, assigneeId: "ana", expectedVersion: opened.proposals[0].expectedVersion });
    const untouchedDraft = {
      runStatus: "paused", status: "pending", revision: draft.revision, selections: draft.selections,
      erp: { orders: opened.erp.orders, writes: [], requests: [] },
    };

    changeErp("INSERT INTO blocked_erp_operators (owner) VALUES (?)", owner);
    try {
      await test.step("revocation denies confirmation and leaves the draft and ERP untouched", async () => {
        const decisionUrl = `${reviewUrl}/decision`;
        const denied = revokedPage.waitForResponse(response => response.url() === decisionUrl && response.request().method() === "POST");
        await revokedPage.getByRole("button", { name: "Confirmar reasignaciones" }).click();
        expect((await denied).status()).toBe(403);
        await expect(revokedPage.getByRole("region", { name: "Revisión de pedidos" }).getByRole("alert"))
          .toHaveText("Tu permiso para reasignar pedidos ya no está vigente. El borrador sigue guardado.");
        expect(await (await operator.request.get(reviewUrl)).json()).toMatchObject(untouchedDraft);
        await revokedPage.reload();
        await expect(picker).toHaveValue("ana");

        const reopened = await operator.request.post(`${tools}/${toolId}/runs`, { data: {} });
        await expect(reopened).toBeOK();
        const fresh = await reopened.json();
        const deniedWrite = await operator.request.post(`${reviews}/${fresh.id}/decision`, {
          data: { status: "confirmed", revision: fresh.revision, selections: fresh.selections },
        });
        expect(deniedWrite.status()).toBe(403);
        const snapshot = await (await operator.request.get(`${reviews}/${fresh.id}`)).json();
        expect(snapshot.erp).toMatchObject({ orders: fresh.erp.orders, writes: [], requests: [] });
      });

      await test.step("the other operator can still save their own order", async () => {
        const activeOrder = active.proposals[0].orderId;
        await page.getByLabel(`Responsable de ${activeOrder}`, { exact: true }).selectOption("ana");
        await expect(page.getByRole("status")).toHaveText("Borrador guardado");
        await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
        await expect(page.getByText(`${activeOrder} · Ana · Reasignado`)).toBeVisible();
        const applied = await (await request.get(`${reviews}/${active.id}`)).json();
        expect(applied.erp.writes).toMatchObject([{ orderId: activeOrder, assigneeId: "ana" }]);
        expect(await (await operator.request.get(reviewUrl)).json()).toMatchObject(untouchedDraft);
      });
    } finally {
      changeErp("DELETE FROM blocked_erp_operators WHERE owner = ?", owner);
    }

    await revokedPage.getByRole("button", { name: "Confirmar reasignaciones" }).click();
    await expect(revokedPage.getByText(`${orderId} · Ana · Reasignado`)).toBeVisible();
    const applied = await (await operator.request.get(reviewUrl)).json();
    expect(applied.erp.writes).toMatchObject([{ orderId, assigneeId: "ana" }]);
  } finally {
    await operator.close();
  }
});

test("resumes the remaining orders after permission is restored during confirmation", async ({ page, request }) => {
  await page.goto("/erp-review");
  await page.getByRole("button", { name: "Revisar pedidos pendientes" }).click();
  await expect(page.getByRole("combobox")).toHaveCount(3);
  const reviewId = new URL(page.url()).searchParams.get("review")!;
  const review = await (await request.get(`${reviews}/${reviewId}`)).json() as {
    proposals: { orderId: string; proposedAssigneeId: string; eligibleAssigneeIds: string[] }[];
  };
  const choices = new Map<string, string>();
  for (const proposal of review.proposals) {
    const assignee = proposal.eligibleAssigneeIds.find((id) => id !== proposal.proposedAssigneeId)!;
    choices.set(proposal.orderId, assignee);
    await page.getByLabel(`Responsable de ${proposal.orderId}`, { exact: true }).selectOption(assignee);
  }
  await expect(page.getByRole("status")).toHaveText("Borrador guardado");

  const owner = JSON.stringify(["demo", "demo-user"]);
  const quotedOwner = owner.replaceAll("'", "''");
  const trigger = `block_after_first_write_${crypto.randomUUID().replaceAll("-", "")}`;
  execErp(`CREATE TRIGGER ${trigger} AFTER INSERT ON committed_requests
    BEGIN INSERT OR IGNORE INTO blocked_erp_operators(owner) VALUES ('${quotedOwner}'); END;`);
  try {
    const decisionUrl = `${reviews}/${reviewId}/decision`;
    const firstDecision = page.waitForResponse((response) =>
      response.url() === decisionUrl && response.request().method() === "POST");
    await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
    const firstResponse = await firstDecision;
    expect(firstResponse.ok()).toBe(true);
    const reopened = await firstResponse.json();
    expect(reopened).toMatchObject({ status: "pending", runStatus: "paused" });
    expect(reopened.erp.writes).toHaveLength(1);
    await expect(page.getByRole("button", { name: "Confirmar reasignaciones" })).toBeVisible();
    const first = review.proposals[0]!;
    await expect(page.getByLabel(`Responsable de ${first.orderId}`, { exact: true }))
      .toHaveValue(choices.get(first.orderId)!);

    execErp(`DROP TRIGGER ${trigger}`);
    execErp("DELETE FROM blocked_erp_operators WHERE owner = ?", owner);
    const retryDecision = page.waitForResponse((response) =>
      response.url() === decisionUrl && response.request().method() === "POST");
    await page.getByRole("button", { name: "Confirmar reasignaciones" }).click();
    expect((await retryDecision).ok()).toBe(true);

    const final = await (await request.get(`${reviews}/${reviewId}`)).json();
    expect(final).toMatchObject({ status: "confirmed", runStatus: "completed" });
    expect(final.erp.writes).toHaveLength(review.proposals.length);
    expect(final.erp.writes.map(({ orderId }: { orderId: string }) => orderId).sort())
      .toEqual(review.proposals.map(({ orderId }) => orderId).sort());
    for (const proposal of review.proposals) {
      expect(final.outcome.assignments).toContainEqual(expect.objectContaining({
        orderId: proposal.orderId,
        assigneeId: choices.get(proposal.orderId),
        status: "applied",
      }));
    }
  } finally {
    execErp(`DROP TRIGGER IF EXISTS ${trigger}`);
    execErp("DELETE FROM blocked_erp_operators WHERE owner = ?", owner);
  }
});
