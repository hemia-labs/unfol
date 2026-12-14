import { expect, test } from "@playwright/test";

test("opens Orders by default and links the public examples", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/orders/");
  const navigation = page.getByRole("navigation", { name: "Playground examples" });
  const examples = ["Orders", "Agent workspace", "ERP Review with Fevex"];
  await expect(navigation.getByRole("link")).toHaveText(examples);
  await expect(navigation.getByRole("link", { name: "Orders", exact: true })).toHaveAttribute("aria-current", "page");

  await navigation.getByRole("link", { name: "ERP Review with Fevex" }).click();
  await expect(page).toHaveURL("/erp-review/");
  await expect(navigation.getByRole("link")).toHaveText(examples);
  await expect(navigation.getByRole("link", { name: "ERP Review with Fevex" })).toHaveAttribute("aria-current", "page");

  await navigation.getByRole("link", { name: "Agent workspace" }).click();
  await expect(page).toHaveURL("/agent/");
  await expect(navigation.getByRole("link")).toHaveText(examples);
  await expect(navigation.getByRole("link", { name: "Agent workspace" })).toHaveAttribute("aria-current", "page");

  await navigation.getByRole("link", { name: "Orders" }).click();
  await expect(page).toHaveURL("/orders/");
  await expect(page.getByRole("heading", { name: "My orders" })).toBeVisible();
});

test("filters example orders by status and restores the full list", async ({ page }) => {
  await page.goto("/orders/");
  const filter = page.getByRole("combobox", { name: "Status" });
  const orders = page.getByRole("table").getByRole("rowheader");
  const count = page.getByRole("status");
  await expect(orders).toHaveCount(5);

  await filter.selectOption("delivered");
  await expect(orders).toHaveText([/#1046/, /#1045/]);
  await expect(count).toHaveText("2 orders");

  await filter.selectOption("cancelled");
  await expect(orders).toHaveText([/#1044/]);
  await expect(count).toHaveText("1 order");

  await filter.selectOption("");
  await expect(orders).toHaveCount(5);
  await expect(count).toHaveText("5 orders");
});

test("bookmarks open the English examples and preserve their query and fragment", async ({ page }) => {
  const bookmarks = [
    ["/consulta/", "/order-search/", "Order search"],
    ["/dos-vistas/", "/two-views/", "Two views"],
    ["/pedidos/", "/orders/", "Orders"],
    ["/revision-erp/", "/erp-review/", "ERP Review with Fevex"],
  ] as const;

  for (const [oldPath, path, title] of bookmarks) {
    const suffix = "?operator=2&review=saved#details";
    await page.goto(oldPath + suffix);
    await expect(page).toHaveURL(path + suffix);
    await expect(page).toHaveTitle(title + " · Unfol Playground");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  }
});
