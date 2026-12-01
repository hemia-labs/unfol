import { expect, test } from "@playwright/test";

test("a registered React button dispatches the current value of an editable field", async ({ page }) => {
  await page.goto("/react/");
  const input = page.getByRole("textbox", { name: "Order number" });
  const result = page.getByRole("status");
  const search = page.getByRole("button", { name: "Find order" });

  await input.fill("A-17");
  await expect(result).toHaveText("Enter an order number to search.");
  await search.click();
  await expect(result).toHaveText("A-17 · Preparing");

  await input.fill("B-22");
  await expect(result).toHaveText("A-17 · Preparing");
  await search.click();
  await expect(result).toHaveText("B-22 · In transit");
});

test("a host data update keeps the same focused React input and its caret", async ({ page }) => {
  await page.goto("/react/");
  const input = page.getByRole("textbox", { name: "Order number" });
  await input.fill("A-17");
  await input.press("Home");
  await expect(input).toBeFocused();

  // Native form submission activates the registered button without blurring the field.
  await input.press("Enter");

  await expect(page.getByRole("status")).toHaveText("A-17 · Preparing");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("A-17");
  expect(await input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(0);
  await page.keyboard.type("X");
  await expect(input).toHaveValue("XA-17");
});
