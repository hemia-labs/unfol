import { expect, test } from "@playwright/test";

type DosVistasWindow = Window & {
  dosVistas: {
    readonly calls: number;
    errors: Array<{ code: string; message: string }>;
    resolve(query: string, rows: unknown): Promise<void>;
    reject(query: string, message: string): Promise<void>;
    remountA(): void;
  };
};

test("only the latest search publishes rows and two views stay isolated", async ({ page }) => {
  await page.goto("/dos-vistas/?manual=1");

  const viewA = page.locator("#view-a");
  const viewB = page.locator("#view-b");
  const input = viewA.getByLabel("Número de pedido");
  const search = viewA.getByRole("button", { name: "Buscar" });

  await input.fill("A-17");
  await search.click();
  await input.fill("B-22");
  await search.click();

  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.resolve("B-22", [
      { numero: "B-22", estado: "En camino" },
    ]),
  );
  await expect(viewA.getByRole("table")).toContainText("B-22");
  await expect(input).toHaveValue("B-22");

  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.resolve("A-17", [
      { numero: "A-17", estado: "En preparación" },
    ]),
  );

  await expect(viewA.locator("tbody tr")).toHaveCount(1);
  await expect(viewA.getByRole("table")).toContainText("B-22");
  await expect(viewA.getByRole("table")).not.toContainText("A-17");
  await expect(viewB.locator("tbody tr")).toHaveCount(0);
});

test("ignores a pending response from a view that was unmounted and remounted", async ({ page }) => {
  await page.goto("/dos-vistas/?manual=1");

  const viewA = page.locator("#view-a");
  const input = viewA.getByLabel("Número de pedido");
  await input.fill("A-17");
  await viewA.getByRole("button", { name: "Buscar" }).click();

  await page.evaluate(() => (window as unknown as DosVistasWindow).dosVistas.remountA());

  await expect(viewA.getByLabel("Número de pedido")).toHaveValue("");
  await expect(viewA.locator("tbody tr")).toHaveCount(0);

  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.resolve("A-17", [
      { numero: "A-17", estado: "En preparación" },
    ]),
  );

  await expect(viewA.locator("tbody tr")).toHaveCount(0);
  await expect(page.locator("#view-b tbody tr")).toHaveCount(0);
});

test("keeps B-22 in view B while A is unmounted and remounted", async ({ page }) => {
  await page.goto("/dos-vistas/?manual=1");

  const viewA = page.locator("#view-a");
  const viewB = page.locator("#view-b");
  const inputA = viewA.getByLabel("Número de pedido");
  const inputB = viewB.getByLabel("Número de pedido");

  await inputA.fill("A-17");
  await viewA.getByRole("button", { name: "Buscar" }).click();
  await expect(inputB).toHaveValue("");
  await expect(viewB.locator("tbody tr")).toHaveCount(0);

  await inputB.fill("B-22");
  await viewB.getByRole("button", { name: "Buscar" }).click();

  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.resolve("B-22", [
      { numero: "B-22", estado: "En camino" },
    ]),
  );
  await expect(viewB.getByRole("table")).toContainText("B-22");
  await expect(inputB).toHaveValue("B-22");
  await expect(viewA.locator("tbody tr")).toHaveCount(0);

  await page.evaluate(() => (window as unknown as DosVistasWindow).dosVistas.remountA());
  await expect(viewA.getByLabel("Número de pedido")).toHaveValue("");
  await expect(viewA.locator("tbody tr")).toHaveCount(0);
  await expect(viewB.getByRole("table")).toContainText("B-22");

  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.resolve("A-17", [
      { numero: "A-17", estado: "En preparación" },
    ]),
  );

  await expect(viewA.locator("tbody tr")).toHaveCount(0);
  await expect(viewB.getByRole("table")).toContainText("B-22");
  expect(await page.evaluate(() => (window as unknown as DosVistasWindow).dosVistas.calls)).toBe(2);
});

test("ignores a late error from before remounting A", async ({ page }) => {
  await page.goto("/dos-vistas/?manual=1");

  const viewA = page.locator("#view-a");
  const input = viewA.getByLabel("Número de pedido");
  await input.fill("A-17");
  await viewA.getByRole("button", { name: "Buscar" }).click();

  await page.evaluate(() => (window as unknown as DosVistasWindow).dosVistas.remountA());
  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.reject("A-17", "network down"),
  );

  await expect(page.locator("#dos-vistas-errors")).toBeHidden();
  const errors = await page.evaluate(
    () => (window as unknown as DosVistasWindow).dosVistas.errors,
  );
  expect(errors).toHaveLength(0);
  await expect(viewA.locator("tbody tr")).toHaveCount(0);
  await expect(page.locator("#view-b tbody tr")).toHaveCount(0);
});

test("ignores errors from a stale search", async ({ page }) => {
  await page.goto("/dos-vistas/?manual=1");

  const viewA = page.locator("#view-a");
  const input = viewA.getByLabel("Número de pedido");
  const search = viewA.getByRole("button", { name: "Buscar" });

  await input.fill("A-17");
  await search.click();
  await input.fill("B-22");
  await search.click();

  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.resolve("B-22", [
      { numero: "B-22", estado: "En camino" },
    ]),
  );
  await expect(viewA.getByRole("table")).toContainText("B-22");

  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.reject("A-17", "network down"),
  );

  await expect(page.locator("#dos-vistas-errors")).toBeHidden();
  await expect(viewA.getByRole("table")).toContainText("B-22");
});

test("reports invalid rows and keeps the previous table", async ({ page }) => {
  await page.goto("/dos-vistas/?manual=1");

  const viewA = page.locator("#view-a");
  const input = viewA.getByLabel("Número de pedido");
  const search = viewA.getByRole("button", { name: "Buscar" });

  await input.fill("A-17");
  await search.click();
  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.resolve("A-17", [
      { numero: "A-17", estado: "En preparación" },
    ]),
  );
  await expect(viewA.locator("tbody tr")).toHaveCount(1);

  await input.fill("B-22");
  await search.click();
  await page.evaluate(() =>
    (window as unknown as DosVistasWindow).dosVistas.resolve("B-22", [
      { numero: 42, estado: null },
    ]),
  );

  await expect(page.locator("#dos-vistas-errors")).toContainText("INVALID_ORDER_ROWS");
  const errors = await page.evaluate(
    () => (window as unknown as DosVistasWindow).dosVistas.errors,
  );
  expect(errors).toHaveLength(1);
  expect(errors[0]?.code).toBe("INVALID_ORDER_ROWS");
  await expect(viewA.locator("tbody tr")).toHaveCount(1);
  await expect(viewA.getByRole("table")).toContainText("A-17");
  await expect(viewA.getByRole("table")).not.toContainText("B-22");
});
