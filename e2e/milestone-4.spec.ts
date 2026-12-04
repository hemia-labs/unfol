import { expect, test } from "@playwright/test";

type TwoViewsWindow = Window & {
  twoViews: {
    readonly calls: number;
    errors: Array<{ code: string; message: string }>;
    resolve(query: string, rows: unknown): Promise<void>;
    reject(query: string, message: string): Promise<void>;
    remountA(): void;
  };
};

test("a search for an inherited name clears the previous order without an error", async ({ page }) => {
  await page.goto("/two-views/");

  const view = page.locator("#view-a");
  const input = view.getByLabel("Order number");
  const search = view.getByRole("button", { name: "Search" });

  await input.fill("A-17");
  await search.click();
  await expect(view.getByRole("table")).toContainText("A-17");

  await input.fill("constructor");
  await search.click();
  await expect(view.locator("tbody tr")).toHaveCount(0);
  await expect(page.locator("#two-views-errors")).toBeHidden();
});

test("only the latest search publishes rows and two views stay isolated", async ({ page }) => {
  await page.goto("/two-views/?manual=1");

  const viewA = page.locator("#view-a");
  const viewB = page.locator("#view-b");
  const input = viewA.getByLabel("Order number");
  const search = viewA.getByRole("button", { name: "Search" });

  await input.fill("A-17");
  await search.click();
  await input.fill("B-22");
  await search.click();

  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.resolve("B-22", [
      { orderNumber: "B-22", status: "In transit" },
    ]),
  );
  await expect(viewA.getByRole("table")).toContainText("B-22");
  await expect(input).toHaveValue("B-22");

  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.resolve("A-17", [
      { orderNumber: "A-17", status: "Preparing" },
    ]),
  );

  await expect(viewA.locator("tbody tr")).toHaveCount(1);
  await expect(viewA.getByRole("table")).toContainText("B-22");
  await expect(viewA.getByRole("table")).not.toContainText("A-17");
  await expect(viewB.locator("tbody tr")).toHaveCount(0);
});

test("ignores a pending response from a view that was unmounted and remounted", async ({ page }) => {
  await page.goto("/two-views/?manual=1");

  const viewA = page.locator("#view-a");
  const input = viewA.getByLabel("Order number");
  await input.fill("A-17");
  await viewA.getByRole("button", { name: "Search" }).click();

  await page.evaluate(() => (window as unknown as TwoViewsWindow).twoViews.remountA());

  await expect(viewA.getByLabel("Order number")).toHaveValue("");
  await expect(viewA.locator("tbody tr")).toHaveCount(0);

  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.resolve("A-17", [
      { orderNumber: "A-17", status: "Preparing" },
    ]),
  );

  await expect(viewA.locator("tbody tr")).toHaveCount(0);
  await expect(page.locator("#view-b tbody tr")).toHaveCount(0);
});

test("keeps B-22 in view B while A is unmounted and remounted", async ({ page }) => {
  await page.goto("/two-views/?manual=1");

  const viewA = page.locator("#view-a");
  const viewB = page.locator("#view-b");
  const inputA = viewA.getByLabel("Order number");
  const inputB = viewB.getByLabel("Order number");

  await inputA.fill("A-17");
  await viewA.getByRole("button", { name: "Search" }).click();
  await expect(inputB).toHaveValue("");
  await expect(viewB.locator("tbody tr")).toHaveCount(0);

  await inputB.fill("B-22");
  await viewB.getByRole("button", { name: "Search" }).click();

  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.resolve("B-22", [
      { orderNumber: "B-22", status: "In transit" },
    ]),
  );
  await expect(viewB.getByRole("table")).toContainText("B-22");
  await expect(inputB).toHaveValue("B-22");
  await expect(viewA.locator("tbody tr")).toHaveCount(0);

  await page.evaluate(() => (window as unknown as TwoViewsWindow).twoViews.remountA());
  await expect(viewA.getByLabel("Order number")).toHaveValue("");
  await expect(viewA.locator("tbody tr")).toHaveCount(0);
  await expect(viewB.getByRole("table")).toContainText("B-22");

  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.resolve("A-17", [
      { orderNumber: "A-17", status: "Preparing" },
    ]),
  );

  await expect(viewA.locator("tbody tr")).toHaveCount(0);
  await expect(viewB.getByRole("table")).toContainText("B-22");
  expect(await page.evaluate(() => (window as unknown as TwoViewsWindow).twoViews.calls)).toBe(2);
});

test("ignores a late error from before remounting A", async ({ page }) => {
  await page.goto("/two-views/?manual=1");

  const viewA = page.locator("#view-a");
  const input = viewA.getByLabel("Order number");
  await input.fill("A-17");
  await viewA.getByRole("button", { name: "Search" }).click();

  await page.evaluate(() => (window as unknown as TwoViewsWindow).twoViews.remountA());
  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.reject("A-17", "network down"),
  );

  await expect(page.locator("#two-views-errors")).toBeHidden();
  const errors = await page.evaluate(
    () => (window as unknown as TwoViewsWindow).twoViews.errors,
  );
  expect(errors).toHaveLength(0);
  await expect(viewA.locator("tbody tr")).toHaveCount(0);
  await expect(page.locator("#view-b tbody tr")).toHaveCount(0);
});

test("ignores errors from a stale search", async ({ page }) => {
  await page.goto("/two-views/?manual=1");

  const viewA = page.locator("#view-a");
  const input = viewA.getByLabel("Order number");
  const search = viewA.getByRole("button", { name: "Search" });

  await input.fill("A-17");
  await search.click();
  await input.fill("B-22");
  await search.click();

  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.resolve("B-22", [
      { orderNumber: "B-22", status: "In transit" },
    ]),
  );
  await expect(viewA.getByRole("table")).toContainText("B-22");

  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.reject("A-17", "network down"),
  );

  await expect(page.locator("#two-views-errors")).toBeHidden();
  await expect(viewA.getByRole("table")).toContainText("B-22");
});

test("reports invalid rows and keeps the previous table", async ({ page }) => {
  await page.goto("/two-views/?manual=1");

  const viewA = page.locator("#view-a");
  const input = viewA.getByLabel("Order number");
  const search = viewA.getByRole("button", { name: "Search" });

  await input.fill("A-17");
  await search.click();
  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.resolve("A-17", [
      { orderNumber: "A-17", status: "Preparing" },
    ]),
  );
  await expect(viewA.locator("tbody tr")).toHaveCount(1);

  await input.fill("B-22");
  await search.click();
  await page.evaluate(() =>
    (window as unknown as TwoViewsWindow).twoViews.resolve("B-22", [
      { orderNumber: 42, status: null },
    ]),
  );

  await expect(page.locator("#two-views-errors")).toContainText("INVALID_ORDER_ROWS");
  const errors = await page.evaluate(
    () => (window as unknown as TwoViewsWindow).twoViews.errors,
  );
  expect(errors).toHaveLength(1);
  expect(errors[0]?.code).toBe("INVALID_ORDER_ROWS");
  await expect(viewA.locator("tbody tr")).toHaveCount(1);
  await expect(viewA.getByRole("table")).toContainText("A-17");
  await expect(viewA.getByRole("table")).not.toContainText("B-22");
});
