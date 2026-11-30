import { expect, test, type APIRequestContext } from "@playwright/test";

const api = process.env.UNFOL_E2E_API;
const prompt = "Créame un dashboard de ventas";
const answer = "Tu dashboard de ventas está listo.";

type Calls = { createView: number; generate: number; agentModel: number; generatorModel: number };

async function getFixture(request: APIRequestContext): Promise<{ calls: Calls; salesMonths: string[]; spec: unknown }> {
  const response = await request.get(`${api}/unfol/test`);
  expect(response.ok()).toBeTruthy();
  return response.json();
}

async function changeFixture(request: APIRequestContext, data: {
  lock?: boolean; aprilAmount?: number; generationPaused?: boolean;
}) {
  expect((await request.patch(`${api}/unfol/test`, { data })).ok()).toBeTruthy();
}

function afterOneSalesTurn(calls: Calls): Calls {
  return {
    createView: calls.createView + 1,
    generate: calls.generate + 1,
    agentModel: calls.agentModel + 2,
    generatorModel: calls.generatorModel + 1,
  };
}

test.afterEach(async ({ request }) => {
  await changeFixture(request, { lock: false, aprilAmount: 250, generationPaused: false });
});

test("restores the sales artifact and deduplicates its Fevex event without another model call", async ({ page, request }) => {
  const baseline = await getFixture(request);
  const salesMonths = async () => (await getFixture(request)).salesMonths.slice(baseline.salesMonths.length);
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/?agent=sales-dashboard");
  await expect(page.getByRole("button", { name: prompt })).toBeVisible();
  await page.getByRole("textbox", { name: "Prompt" }).fill(prompt);
  const createdDownload = page.waitForResponse((response) =>
    response.request().method() === "GET" && new URL(response.url()).pathname.startsWith("/v1/artifacts/"),
  );
  await page.getByRole("textbox", { name: "Prompt" }).press("Enter");

  const card = page.getByRole("region", { name: "Dashboard de ventas" });
  const month = card.getByLabel("Mes");
  const total = card.locator(".unfol-sales-total");
  const day = card.locator("li").filter({ has: page.locator('time[datetime="2026-04-02"]') });
  const originalAssistant = page.locator("article.message.assistant").filter({ hasText: answer });
  await expect(originalAssistant.getByRole("region", { name: "Dashboard de ventas" })).toHaveCount(1);
  await expect(page.locator("article.message.user")).toHaveText(prompt);
  await expect(card.getByRole("heading")).toHaveText("Ventas mensuales");
  await expect(month).toHaveValue("2026-03");
  await expect(total).toContainText(/100\s*MXN/);
  const artifactId = await card.getAttribute("data-artifact-id");
  expect(artifactId).toBeTruthy();
  const download = await createdDownload;
  expect(new URL(download.url()).pathname).toBe(`/v1/artifacts/${artifactId}`);
  expect(download.headers()["content-type"]).toContain("application/json");
  const sessionId = new URL(page.url()).searchParams.get("chat");
  expect(sessionId).toBeTruthy();
  const historyUrl = `${api}/unfol/chat/${sessionId}`;
  const history = async () => {
    const response = await request.get(historyUrl);
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  await expect.poll(async () => {
    const [turn] = await history();
    return [turn.status, turn.dashboards[0]?.lastLoadedMonth];
  }).toEqual(["completed", "2026-03"]);

  const initial = await getFixture(request);
  expect(await download.json()).toEqual(initial.spec);
  expect(initial.calls).toEqual(afterOneSalesTurn(baseline.calls));
  expect(await salesMonths()).toEqual(["2026-03"]);
  await changeFixture(request, { lock: true });

  const [{ runId, dashboards: [reference] }] = await history();
  expect(reference).toMatchObject({ runId, artifactId, lastLoadedMonth: "2026-03" });
  expect(reference.toolCallId).toBeTruthy();
  const lockedCalls = async () => expect((await getFixture(request)).calls).toEqual(initial.calls);
  expect((await request.get(historyUrl, { headers: { authorization: "Bearer bob-token" } })).status()).toBe(403);
  expect((await request.get(download.url(), { headers: { authorization: "Bearer bob-token" } })).status()).toBe(403);
  expect((await request.get(`${historyUrl}/sales?month=2026-04`, { headers: { authorization: "Bearer bob-token" } })).status()).toBe(403);
  expect((await request.patch(`${historyUrl}/runs/${runId}/dashboards/${reference.toolCallId}`, {
    headers: { authorization: "Bearer bob-token" }, data: { month: "2026-04" },
  })).status()).toBe(403);

  await month.fill("2026-04");
  await expect(total).toContainText(/250\s*MXN/);
  await expect(day).toContainText(/250\s*MXN/);
  await expect(day.locator("time")).toHaveText(/2.*abr.*2026/i);
  const aprilReference = { ...reference, lastLoadedMonth: "2026-04" };
  await expect.poll(async () => (await history())[0].dashboards).toEqual([aprilReference]);
  expect(await salesMonths()).toEqual(["2026-03", "2026-04"]);
  await lockedCalls();

  await changeFixture(request, { aprilAmount: 275 });
  const reloadedDownload = page.waitForResponse((response) => response.url() === download.url());
  await page.reload();
  await expect(originalAssistant.getByRole("region", { name: "Dashboard de ventas" })).toHaveCount(1);
  await expect(page.locator("article.message.user")).toHaveText(prompt);
  await expect(card).toHaveAttribute("data-artifact-id", artifactId!);
  await expect(month).toHaveValue("2026-04");
  await expect(total).toContainText(/275\s*MXN/);
  await expect(day).toContainText(/275\s*MXN/);
  expect(await (await reloadedDownload).json()).toEqual(initial.spec);
  expect(await salesMonths()).toEqual(["2026-03", "2026-04", "2026-04"]);
  await lockedCalls();

  const replay = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/v1/runs/${runId}/events`,
  );
  const replayed = await page.evaluate((id) => new Promise((resolve) => {
    window.addEventListener("unfol:replayed", (event) => resolve((event as CustomEvent<number>).detail), { once: true });
    window.dispatchEvent(new CustomEvent("unfol:replay", { detail: id }));
  }), runId);
  const response = await replay;
  expect(replayed).toBe(1);
  const stream = await response.text();
  expect(stream).toContain("artifact.created");
  expect(stream).toContain(artifactId!);
  expect(stream).toContain(reference.toolCallId);
  await expect(card).toHaveCount(1);
  await expect(month).toHaveValue("2026-04");
  await expect(total).toContainText(/275\s*MXN/);
  expect((await history())[0].dashboards).toEqual([aprilReference]);
  expect(await salesMonths()).toEqual(["2026-03", "2026-04", "2026-04"]);
  await lockedCalls();

  await test.step("keeps the last loaded month after an invalid response and ignores a late response", async () => {
    const may = `${historyUrl}/sales?month=2026-05`;
    let releaseMay: () => void = () => {};
    const holdMay = new Promise<void>((resolve) => { releaseMay = resolve; });
    let finishMay: () => void = () => {};
    const mayReplied = new Promise<void>((resolve) => { finishMay = resolve; });
    let attempts = 0;
    await page.route(may, async (route) => {
      attempts++;
      if (attempts === 1) {
        await route.fulfill({ json: { month: "2026-05", total: 999, daily: [{ date: "2026-05-99", amount: 999 }] } });
        return;
      }
      await holdMay;
      await route.fulfill({ json: { month: "2026-05", total: 999, daily: [{ date: "2026-05-02", amount: 999 }] } }).catch(() => {});
      finishMay();
    });

    try {
      await month.fill("2026-05");
      await expect(card.getByRole("alert")).toContainText("No se pudieron cargar");
      await expect(total).toContainText(/275\s*MXN/);
      expect((await history())[0].dashboards).toEqual([aprilReference]);
      const retry = page.waitForRequest(may);
      await card.getByRole("button", { name: "Reintentar" }).click();
      await retry;
      await month.fill("2026-06");
      await expect(total.locator("strong")).toHaveText(/^0\s*MXN$/);
      const juneReference = { ...reference, lastLoadedMonth: "2026-06" };
      await expect.poll(async () => (await history())[0].dashboards).toEqual([juneReference]);
      releaseMay();
      await mayReplied;
      await expect(card.getByRole("alert")).toHaveCount(0);
      await expect(month).toHaveValue("2026-06");
      await expect(total).not.toContainText(/999/);
      expect((await history())[0].dashboards).toEqual([juneReference]);
    } finally {
      releaseMay();
      await page.unroute(may);
    }
  });
  await lockedCalls();
  expect(browserErrors).toEqual([]);
});

test("reconnects to a running dashboard turn after a page reload", async ({ page, request }) => {
  const baseline = await getFixture(request);
  await changeFixture(request, { generationPaused: true });
  const startedRuns: string[] = [];
  page.on("request", (outgoing) => {
    if (outgoing.method() === "POST" && new URL(outgoing.url()).pathname === "/v1/agents/sales-dashboard/runs") {
      startedRuns.push(outgoing.url());
    }
  });

  await page.goto("/?agent=sales-dashboard");
  const composer = page.getByRole("textbox", { name: "Prompt" });
  await expect(composer).toBeEnabled();
  await composer.fill(prompt);
  await composer.press("Enter");
  await expect(page).toHaveURL(/chat=/);
  await expect.poll(async () => (await getFixture(request)).calls.generatorModel)
    .toBe(baseline.calls.generatorModel + 1);

  const sessionId = new URL(page.url()).searchParams.get("chat");
  const historyUrl = `${api}/unfol/chat/${sessionId}`;
  const loadedHistory = page.waitForResponse(historyUrl);
  await page.reload();
  const [activeTurn] = await (await loadedHistory).json();
  expect(activeTurn).toMatchObject({ status: "running", dashboards: [] });
  await expect(page.getByRole("button", { name: "Cancelar run" })).toBeEnabled();
  await expect(composer).toBeDisabled();

  await changeFixture(request, { generationPaused: false });
  const assistant = page.locator("article.message.assistant").filter({ hasText: answer });
  const card = assistant.getByRole("region", { name: "Dashboard de ventas" });
  await expect(card).toHaveCount(1);
  await expect(card.getByLabel("Mes")).toHaveValue("2026-03");
  await expect(card.locator(".unfol-sales-total")).toContainText(/100\s*MXN/);
  await expect(composer).toBeEnabled();
  await expect(page.locator("article.message.user")).toHaveText(prompt);

  const artifactId = await card.getAttribute("data-artifact-id");
  expect(artifactId).toBeTruthy();
  await expect.poll(async () => {
    const [turn] = await (await request.get(historyUrl)).json();
    return { runId: turn.runId, status: turn.status, dashboards: turn.dashboards };
  }).toMatchObject({
    runId: activeTurn.runId, status: "completed",
    dashboards: [{ runId: activeTurn.runId, artifactId, lastLoadedMonth: "2026-03" }],
  });
  expect(startedRuns).toHaveLength(1);
  const after = await getFixture(request);
  expect(after.calls).toEqual(afterOneSalesTurn(baseline.calls));
  expect(after.salesMonths.slice(baseline.salesMonths.length)).toEqual(["2026-03"]);
});
