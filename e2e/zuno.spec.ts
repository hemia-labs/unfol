import { expect, test } from "@playwright/test";

test("registers a subset of ZUNO components together with a host component", async ({ page }) => {
  await page.goto("/tests/zuno.html");
  const view = page.getByRole("region", { name: "Upcoming departures" });
  await expect(view.getByRole("heading")).toBeVisible();
  await expect(page.getByLabel("Unregistered component")).toHaveText("root.type: unknown component TextField.");
  const table = view.getByRole("table", { name: "Departure times" });
  await expect(table.getByRole("cell", { name: "North Station and Botanical Gardens" })).toBeVisible();
  await view.getByRole("combobox", { name: "Train line" }).selectOption("South");
  await expect(table.getByRole("cell", { name: "Riverfront" })).toBeVisible();
  const confirm = view.getByRole("button", { name: "Confirm line" });
  await expect(confirm).toHaveCSS("min-height", "36px");
  await confirm.press("Enter");
  await expect(view.getByRole("status")).toHaveText("South confirmed");
  await view.getByRole("combobox", { name: "Train line" }).selectOption("East");
  await expect(view.getByText("No records")).toBeVisible();
  await expect(view.getByRole("status")).toBeEmpty();
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("uses the ZUNO text input binding and keeps the view usable on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto("/tests/zuno.html?note");
  const view = page.getByRole("region", { name: "Upcoming departures" });
  const input = view.getByRole("textbox", { name: "Dispatch note" });
  await input.fill("Call the station");
  await input.press("Tab");
  const confirm = view.getByRole("button", { name: "Confirm line" });
  await expect(confirm).toBeFocused();
  await confirm.press("Enter");
  await expect(view.getByRole("status")).toHaveText("North confirmed · Call the station");
  await expect(input).toHaveValue("Call the station");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("composes responsive summaries, feedback and an editable form from the essential catalog", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto("/tests/zuno.html?essentials");
  await expect(page.getByText("2 routes", { exact: true })).toBeVisible();
  await expect(page.getByText("4 trips", { exact: true })).toBeVisible();
  const view = page.getByRole("region", { name: "Route setup" });
  const badge = view.getByText("Draft", { exact: true });
  await expect(badge).toBeVisible();
  const badgeSize = await badge.evaluate(element => ({
    badge: element.getBoundingClientRect().width,
    container: element.parentElement!.clientWidth,
  }));
  expect(badgeSize.badge).toBeLessThan(badgeSize.container);
  await expect(view.getByText("The route code is stored with your dispatch.")).toBeVisible();
  await expect(view.getByRole("status").filter({ hasText: "Weekend timetable" })).toBeVisible();

  const route = view.getByRole("combobox", { name: "Route" });
  await expect(route.locator("option:checked")).toHaveText("Choose a route");
  await route.selectOption({ label: "Airport Express" });
  const access = view.getByRole("checkbox", { name: "Step-free access" });
  await access.press("Space");
  await expect(access).toBeChecked();
  await view.getByRole("textbox", { name: "Dispatch notes" }).fill("Hold for transfer");
  const save = view.getByRole("button", { name: "Save dispatch" });
  await expect(save).toHaveClass(/bg-secondary/);
  await save.press("Enter");
  await expect(view.getByRole("status").filter({ hasText: "AX" })).toHaveText("AX · step-free · Hold for transfer");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("applies layout props while preserving automatic wrapping and defaults", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/tests/zuno.html?essentials");

  const root = page.locator("#view > div");
  const summary = root.locator(":scope > div").first();
  const filters = page.getByRole("combobox", { name: "Route" }).locator("xpath=ancestor::label[1]/..");
  const columns = () => summary.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(" ").length);

  await expect(root).toHaveCSS("gap", "16px");
  await expect(filters).toHaveCSS("display", "flex");
  await expect(filters).toHaveCSS("flex-wrap", "wrap");
  await expect(filters).toHaveCSS("gap", "24px");
  await expect(filters).toHaveCSS("align-items", "end");
  await expect(filters).toHaveCSS("justify-content", "space-between");
  await expect(summary).toHaveCSS("gap", "8px");
  await expect.poll(columns).toBe(2);

  await page.setViewportSize({ width: 375, height: 820 });
  await expect.poll(columns).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
