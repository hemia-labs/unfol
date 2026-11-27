import { expect, test } from "@playwright/test";

test("filters example orders by status and restores the full list", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Pedidos de ejemplo" }).click();
  await expect(page).toHaveURL("/pedidos/");

  const filter = page.getByRole("combobox", { name: "Estado" });
  const orders = page.getByRole("table").getByRole("rowheader");
  const count = page.getByRole("status");
  await expect(orders).toHaveCount(5);

  await filter.selectOption("delivered");
  await expect(orders).toHaveText([/#1046/, /#1045/]);
  await expect(count).toHaveText("2 pedidos");

  await filter.selectOption("cancelled");
  await expect(orders).toHaveText([/#1044/]);
  await expect(count).toHaveText("1 pedido");

  await filter.selectOption("");
  await expect(orders).toHaveCount(5);
  await expect(count).toHaveText("5 pedidos");

  await page.getByRole("link", { name: "Hito 1" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Mis pedidos" })).toBeVisible();
});
