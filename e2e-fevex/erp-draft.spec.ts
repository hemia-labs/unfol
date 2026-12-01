import { expect, test, type Page, type Route } from "@playwright/test";

const playground = `${process.env.UNFOL_E2E_PLAYGROUND}/revision-erp/`;
const reviews = `${process.env.UNFOL_E2E_API}/unfol/erp-reviews`;

async function openDraft(page: Page) {
  await page.goto(playground);
  await page.getByRole("button", { name: "Revisar pedidos pendientes" }).click();
  await page.waitForURL(/review=/);
  const id = new URL(page.url()).searchParams.get("review");
  const first = page.getByLabel("Responsable de A-17");
  const second = page.getByLabel("Responsable de B-22");
  await expect(first).toHaveValue("luis");
  return { url: `${reviews}/${id}`, first, second, status: page.getByRole("status") };
}

async function loseResponse(route: Route) {
  await route.fulfill({
    status: 503,
    headers: { "access-control-allow-origin": "*" },
    json: { message: "No se recibió la respuesta del guardado." },
  });
}

test("reconciles a committed draft after losing the response and saves the latest edit", async ({ page, request }) => {
  const { url, first, second, status } = await openDraft(page);
  const revisions: number[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  page.on("request", (request) => {
    if (request.url() === url && request.method() === "PATCH") revisions.push(request.postDataJSON().revision);
  });
  await page.route(url, async (route) => {
    expect((await route.fetch()).ok()).toBeTruthy();
    await held;
    await loseResponse(route);
  }, { times: 1 });

  try {
    await first.selectOption("ana");
    await expect.poll(async () => (await (await request.get(url)).json()).revision).toBe(1);
    await second.selectOption("luis");
    await expect(status).toHaveText("Guardando borrador…");
  } finally {
    release();
  }

  await expect(status).toHaveText("Borrador guardado");
  expect(revisions).toEqual([0, 1]);
  await page.reload();
  await expect(first).toHaveValue("ana");
  await expect(second).toHaveValue("luis");
  expect(await (await request.get(url)).json()).toMatchObject({ revision: 2, erp: { writes: [] } });
});

test("keeps local edits visible and leaves the server draft intact on a genuine conflict", async ({ page, request }) => {
  const { url, first, second } = await openDraft(page);
  const before = await (await request.get(url)).json();
  const selections = before.selections.map((item: { orderId: string }) =>
    item.orderId === "B-22" ? { ...item, assigneeId: "luis" } : item);
  expect((await request.patch(url, { data: { revision: before.revision, selections } })).ok()).toBeTruthy();
  await first.selectOption("ana");

  await expect(page.getByRole("alert")).toHaveText("La revisión cambió en Fevex. Tus cambios siguen en pantalla.");
  await expect(first).toHaveValue("ana");
  await expect(first).toBeDisabled();
  await expect(page.getByRole("button", { name: "Confirmar reasignaciones" })).toBeDisabled();
  expect(await (await request.get(url)).json()).toMatchObject({ revision: 1, selections, erp: { writes: [] } });

  await page.getByRole("button", { name: "Cargar borrador de Fevex" }).click();
  await expect(first).toHaveValue("luis");
  await expect(second).toHaveValue("luis");
});

test("lets the operator recover an uncertain save when Fevex is reachable again", async ({ page, request }) => {
  const { url, first, status } = await openDraft(page);
  await page.route(url, async (route) => {
    if (route.request().method() === "PATCH") expect((await route.fetch()).ok()).toBeTruthy();
    await loseResponse(route);
  }, { times: 2 });

  await first.selectOption("ana");
  await expect(page.getByRole("alert")).toHaveText("No se recibió la respuesta del guardado.");
  await expect(first).toHaveValue("ana");
  await page.getByRole("button", { name: "Reintentar guardado" }).click();
  await expect(status).toHaveText("Borrador guardado");
  expect(await (await request.get(url)).json()).toMatchObject({ revision: 1, erp: { writes: [] } });
  await page.reload();
  await expect(first).toHaveValue("ana");
});
