import { expect, test } from "@playwright/test";

const api = process.env.UNFOL_E2E_API;
const playground = `${process.env.UNFOL_E2E_PLAYGROUND}/erp-review/`;
const reviews = `${api}/unfol/erp-reviews`;
const tools = `${api}/unfol/erp-tools`;
const modelFixture = `${api}/unfol/test`;

test("saves a procedure and lets another operator run it on fresh orders with the models disconnected", async ({ browser, page, request }) => {
  await page.goto(playground);
  await expect(page.getByRole("link", { name: "Operator 1" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Review pending orders" }).click();
  await expect(page.locator('[data-renderer="unfol-react-zuno"]').getByRole("table", { name: "Proposed assignments" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dismiss review" })).toBeVisible();
  const choice = page.getByLabel("Assignee for A-17");
  await expect(choice).toHaveValue("luis");
  await choice.selectOption("ana");
  await expect(page.getByRole("status")).toHaveText("Draft saved");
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
    await page.getByRole("button", { name: "Confirm reassignments" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Apply reassignments" }).click();
    await expect(page.getByRole("heading", { name: "Decision recorded" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save as tool" })).toHaveCount(0);
    await page.getByRole("button", { name: "Check result" }).click();
    await expect(page.getByText("A-17 · Ana · Reassigned")).toBeVisible();
  });
  const original = await (await request.get(originalUrl)).json();
  expect(original).toMatchObject({ status: "confirmed", runStatus: "completed", generations: 1 });
  expect(original.erp.writes).toHaveLength(1);

  const name = "Reassign test orders";
  await page.getByRole("button", { name: "Save as tool" }).click();
  await expect(page.getByRole("form", { name: "Tool definition" }).getByText(/ask for confirmation/)).toBeVisible();
  await page.getByLabel("Tool name").fill(name);
  await page.getByRole("button", { name: "Publish tool" }).click();
  await expect(page.getByRole("status")).toHaveText(`Tool saved: ${name} · Version 1`);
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
    await otherPage.getByRole("link", { name: "Operator 2" }).click();
    await expect(otherPage.getByRole("link", { name: "Operator 2" })).toHaveAttribute("aria-current", "page");
    await otherPage.getByRole("navigation", { name: "Saved tools" })
      .getByRole("button", { name: `Run ${name}` }).click();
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
    const picker = otherPage.getByLabel(`Assignee for ${orderId}`);
    await expect(picker).toHaveValue("marta");
    expect(await otherPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(otherPage.getByLabel("Assignee for A-17")).toHaveCount(0);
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
        const nextPicker = otherPage.getByLabel(/^Assignee for E-/);
        await nextPicker.selectOption("marta");
        await nextPicker.selectOption("luis");
        await expect(otherPage.getByRole("status")).toHaveText("Saving draft…");
      } finally {
        releaseDraft();
      }
      await expect(otherPage.getByRole("status")).toHaveText("Draft saved");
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
          json: { message: "The ERP could not confirm the changes. Try again." },
        });
      }, { times: 1 });
      const trigger = otherPage.getByRole("button", { name: "Confirm reassignments" });
      const dialog = otherPage.getByRole("alertdialog");
      await trigger.click();
      await expect(dialog).toBeVisible();
      expect((await read()).erp.writes).toEqual([]);
      try {
        await dialog.getByRole("button", { name: "Apply reassignments" }).click();
        await expect(dialog.getByRole("button", { name: "Applying…" })).toBeDisabled();
        await expect(dialog.getByRole("button", { name: "Back to draft" })).toBeDisabled();
      } finally {
        rejectConfirmation();
      }
      await expect(dialog.getByRole("alert")).toHaveText("The ERP could not confirm the changes. Try again.");
      expect(await read()).toMatchObject({
        status: "pending", revision: persisted.revision, selections: persisted.selections, erp: { writes: [] },
      });
      await dialog.getByRole("button", { name: "Back to draft" }).click();
      await expect(trigger).toBeFocused();
      await expect(picker).toHaveValue("ana");
      await otherPage.reload();
      await expect(picker).toHaveValue("ana");
    });

    await otherPage.getByRole("button", { name: "Confirm reassignments" }).click();
    await otherPage.getByRole("alertdialog").getByRole("button", { name: "Apply reassignments" }).click();
    await expect(otherPage.getByText(`${orderId} · Ana · Reassigned`)).toBeVisible();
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
    await expect(otherPage.getByText(`${orderId} · Ana · Reassigned`)).toBeVisible();
    expect((await read()).erp.writes).toEqual(completed.erp.writes);
    expect(await (await request.get(modelFixture)).json()).toMatchObject({ calls: initial.calls, erpModelCalls: initial.erpModelCalls });
  } finally {
    await second.close();
    await request.patch(modelFixture, { data: { lock: false } });
  }
});
