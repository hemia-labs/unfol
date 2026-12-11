import { expect, test } from "@playwright/test";

const api = process.env.UNFOL_E2E_API;
const cases = [
  {
    prompt: "Muéstrame los cinco productos con más ventas en Norte, con gráfica, tabla y selector de sucursal.",
    filter: "Sucursal", selection: "Norte", change: "Centro",
    title: "Productos con más ventas", initial: "5400", updated: "5550",
  },
  {
    prompt: "Crea una tabla de existencias por categoría con selector de almacén, empezando en Central.",
    filter: "Almacén", selection: "Central", change: "Poniente",
    title: "Existencias por categoría", initial: "83", updated: "98",
  },
  {
    prompt: "Grafica los tickets abiertos por prioridad. Déjame cambiar de equipo, empezando en Soporte.",
    filter: "Equipo", selection: "Soporte", change: "Operaciones",
    title: "Tickets abiertos por prioridad", initial: "5", updated: "4",
  },
];

test("creates independent Fevex views, queries authorized sample data and reopens an artifact", async ({ page, request }) => {
  const agents = await (await request.get(`${api}/agents`)).json() as { name: string }[];
  test.skip(!agents.some(({ name }) => name === "data-views"), "This Fevex checkout predates the collection demo.");
  const modelCalls = async () => (await (await request.get(`${api}/unfol/test`)).json()).dataViewModelCalls as number;

  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto("/?agent=data-views");
  let priorSession: string | null = null;
  for (const item of cases) {
    const before = await modelCalls();
    await page.getByRole("button", { name: item.prompt }).click();
    await page.getByRole("textbox", { name: "Prompt" }).press("Enter");
    const card = page.getByRole("region", { name: "Vista de datos" });
    await expect(card.getByRole("heading", { name: item.title })).toBeVisible();
    await expect(card.locator(".unfol-number").first()).toContainText(item.initial);
    const filter = card.getByRole("combobox", { name: item.filter });
    await expect(filter).toHaveValue(item.selection);
    await expect(page.getByText("Tu vista está lista.", { exact: true })).toBeVisible();
    await expect.poll(modelCalls).toBe(before + 3);
    const sessionId = new URL(page.url()).searchParams.get("chat");
    expect(sessionId).toBeTruthy();
    expect(sessionId).not.toBe(priorSession);
    priorSession = sessionId;

    await filter.focus();
    await expect(filter).toBeFocused();
    await filter.selectOption(item.change);
    await expect(card.locator(".unfol-number").first()).toContainText(item.updated);
    expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await modelCalls()).toBe(before + 3);

    if (item.filter === "Sucursal") {
      const artifactId = await card.getAttribute("data-artifact-id");
      expect(artifactId).toBeTruthy();
      const spec = await (await request.get(`${api}/v1/artifacts/${artifactId}`)).json();
      expect(spec.queries).toHaveLength(1);
      const queryUrl = `${api}/unfol/chat/${sessionId}/query`;
      const query = { ...spec.queries[0], filters: [{ field: "branch", op: "eq", value: "Norte" }] };
      expect((await request.post(queryUrl, { data: query, headers: { authorization: "Bearer bob-token" } })).status()).toBe(403);
      expect((await request.post(queryUrl, {
        data: { ...query, measures: [{ op: "sum", field: "product", as: "value" }] },
      })).status()).toBe(400);
      await page.reload();
      await expect(card).toHaveAttribute("data-artifact-id", artifactId!);
      await expect(filter).toHaveValue(item.selection);
      await expect(card.locator(".unfol-number").first()).toContainText(item.initial);
      expect(await modelCalls()).toBe(before + 3);
      await page.setViewportSize({ width: 1280, height: 900 });
    }

    await page.getByRole("button", { name: "Limpiar conversación" }).click();
    await expect(card).toHaveCount(0);
  }
});
