import { expect, test } from "@playwright/test";

type SearchWindow = Window & {
  searchDemo: { calls: number; release(): void };
};

test("searches only on press and preserves the input focus while pending", async ({ page }) => {
  await page.goto("/consulta/?hold=1");

  const input = page.getByLabel("Número de pedido");
  const button = page.getByRole("button", { name: "Buscar" });
  const table = page.getByRole("table");
  const rows = page.locator("tbody tr");

  await input.fill("A-17");
  expect(await page.evaluate(() => (window as unknown as SearchWindow).searchDemo.calls)).toBe(0);

  await button.click();
  await input.focus();

  // The response is still held: focus, value and empty table are verified first.
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("A-17");
  await expect(rows).toHaveCount(0);
  await expect(table).not.toContainText("A-17");
  expect(await page.evaluate(() => (window as unknown as SearchWindow).searchDemo.calls)).toBe(1);

  await page.evaluate(() => (window as unknown as SearchWindow).searchDemo.release());

  await expect(rows).toHaveCount(1);
  await expect(table).toContainText("A-17");
  await expect(table).toContainText("En preparación");
  await expect(input).toHaveValue("A-17");
  await expect(input).toBeFocused();
});
