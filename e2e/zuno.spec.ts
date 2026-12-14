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

test("generates and renders the expanded ZUNO props", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", error => errors.push(error));
  await page.goto("/tests/zuno.html?props");
  const view = page.getByRole("region", { name: "Dispatch settings" });
  await expect(view).toHaveClass(/dispatch-settings/);
  await expect(view.getByRole("heading", { level: 3 })).toHaveText("Dispatch settings");
  await expect(view.locator("code.route-code")).toHaveText("AX");
  await expect(view.getByText("Active", { exact: true })).toHaveClass(/active-route/);
  await expect(view.getByRole("status").filter({ hasText: "Timetable update" })).toHaveClass(/timetable-notice/);

  const email = view.getByRole("textbox", { name: "Email" });
  await expect(email).toHaveAttribute("type", "email");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toHaveAttribute("maxlength", "60");
  await expect(email).toHaveClass(/dispatch-email/);
  await expect(email).toHaveValue("dispatch@example.com");
  await email.fill("operator@example.com");
  await expect(email).toHaveValue("operator@example.com");

  const notes = view.getByRole("textbox", { name: "Notes" });
  await expect(notes).toHaveAttribute("rows", "7");
  await expect(notes).toHaveAttribute("readonly", "");
  await expect(notes).toHaveValue("Rail works");
  await expect(view.getByRole("combobox", { name: "Default line" })).toHaveValue("South");
  const lines = view.getByRole("listbox", { name: "Lines" });
  await expect(lines).toHaveAttribute("size", "4");
  await expect(lines).toHaveValues(["North"]);
  await expect(lines.getByRole("option", { name: "West" })).toBeDisabled();
  await lines.selectOption(["North", "South"]);
  await expect(view.getByText("North, South", { exact: true })).toBeVisible();
  await expect(view.getByRole("checkbox", { name: "Include stops" })).toHaveAttribute("aria-checked", "mixed");

  await expect(view.getByRole("button", { name: "Preview" })).toHaveCSS("min-height", "32px");
  const sending = view.getByRole("button", { name: "Sending" });
  await expect(sending).toHaveAttribute("aria-busy", "true");
  await expect(sending).toBeDisabled();
  const table = view.getByRole("table", { name: "Departures" });
  await expect(table).toHaveClass(/compact-departures/);
  await expect(table.locator("caption")).toHaveText("Today’s departures");
  await expect(view.locator(".departures-scroll")).toHaveAttribute("data-density", "compact");
  await expect(view.locator(".trip-metric [data-direction='up']")).toHaveText("+1");
  await expect(view.getByText("Since yesterday", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("composes row details and restores focus without losing the filter", async ({ page }) => {
  await page.goto("/tests/zuno.html?composition");
  const filter = page.getByRole("combobox", { name: "Train line" });
  await filter.selectOption("South");
  const trigger = page.getByRole("button", { name: "Details" });
  await trigger.press("Enter");
  const detail = page.getByRole("dialog", { name: "Riverfront" });
  await expect(detail).toBeVisible();
  await expect(detail.getByText("08:15")).toBeVisible();
  await detail.getByRole("button", { name: "Close departure" }).click();
  await expect(detail).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(filter).toHaveValue("South");
  await page.getByRole("tab", { name: "Controls" }).click();
  await expect(page.getByRole("heading", { name: "Controls" })).toBeVisible();
  await page.getByRole("button", { name: "Open notice" }).click();
  await expect(page.getByRole("dialog", { name: "Service notice" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Service notice" })).toBeHidden();
  await page.getByRole("tab", { name: "Departures" }).click();
  await expect(filter).toHaveValue("South");
  await expect(page.getByText("Riverfront")).toBeVisible();
});

test("renders the remaining ZUNO adapters and runs their controls", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", error => errors.push(error));
  await page.goto("/tests/zuno.html?composition");
  await page.getByRole("tab", { name: "Controls" }).click();
  // Hover before the expanding panels above the trigger can move it away from the pointer.
  await page.getByRole("button", { name: "More information" }).hover();
  await expect(page.getByRole("tooltip")).toHaveText("Service details");
  await page.getByRole("button", { name: "Context" }).click();
  await expect(page.getByText("Switch to the next train")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Context" })).toBeFocused();
  await page.getByRole("button", { name: "Station" }).click();
  await expect(page.getByText("Platform changes")).toBeVisible();
  await page.getByRole("button", { name: "Expand help" }).click();
  await expect(page.getByText("Arrival times")).toBeVisible();
  await expect(page.getByRole("img", { name: "Ana Rivera" })).toBeVisible();
  await expect(page.locator("img[alt='Station map']")).not.toHaveAttribute("src");
  await expect(page.getByRole("progressbar", { name: "Track work" })).toHaveAttribute("aria-valuenow", "35");
  await expect(page.locator(".test-skeleton")).toBeVisible();
  await expect(page.getByRole("status", { name: "Checking departures" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Service updates" })).toContainText("Updated timetable");
  await page.getByRole("textbox", { name: "Message" }).fill("Report");
  await page.getByRole("radio", { name: "North" }).click();
  await expect(page.getByRole("radio", { name: "North" })).toBeChecked();
  await page.getByRole("switch", { name: "Show disruptions" }).click();
  await expect(page.getByRole("switch", { name: "Show disruptions" })).toBeChecked();
  const slider = page.getByRole("slider", { name: "Distance" });
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuenow", "1");
  await expect(page.getByText("Station site")).not.toHaveAttribute("href");
  await page.getByRole("button", { name: "Display mode" }).click();
  await page.getByRole("menuitem", { name: "Board" }).click();
  for (const name of ["Pin", "South", "Compact"]) {
    const button = page.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
  const pages = page.getByRole("navigation", { name: "Departure pages" });
  await pages.getByRole("button", { name: "Next" }).click();
  await expect(pages.getByRole("button", { name: "2", exact: true })).toHaveAttribute("aria-current", "page");
  expect(errors).toEqual([]);
});

test("searches rows and validates a draft from a composable table without changing the filter", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto("/tests/zuno.html?flex");
  const search = page.getByRole("combobox", { name: "Find a station" });
  await search.fill("never matches");
  await expect(page.getByText("No matching stations")).toBeVisible();
  await search.fill("River");
  await expect(page.getByRole("option", { name: "Riverfront" })).toBeVisible();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(search).toHaveValue("Riverfront");
  const table = page.getByRole("table", { name: "Scheduled departures" });
  await expect(table.getByRole("columnheader", { name: "Station" })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: "Riverfront" })).toBeVisible();
  const open = table.getByRole("button", { name: "Open draft" });
  await open.click();
  const drawer = page.getByRole("dialog", { name: "Riverfront" });
  const note = drawer.getByRole("textbox", { name: "Note" });
  await expect(note).toBeVisible();
  await note.fill("ab");
  await note.press("Tab");
  await expect(drawer.getByText("Use at least 4 characters")).toBeHidden();
  await drawer.getByRole("button", { name: "Validate draft" }).click();
  await expect(note).toBeFocused();
  await expect(note).toHaveAccessibleDescription(/Use at least 4 characters/);
  await expect(drawer.getByText("Confirm the review")).toBeVisible();
  await expect(drawer.getByText("Draft validated")).toBeHidden();
  await note.fill("Call the station");
  await drawer.getByRole("switch", { name: "Reviewed" }).press("Space");
  await note.press("Enter");
  await expect(drawer.getByText("Draft validated")).toBeVisible();
  await drawer.getByRole("button", { name: "Close draft" }).click();
  await expect(drawer).toBeHidden();
  await expect(open).toBeFocused();
  await expect(search).toHaveValue("Riverfront");
  await expect(table.getByRole("rowheader")).toHaveCount(1);
  await search.fill("Airport");
  await page.getByRole("option", { name: "Airport" }).click();
  await expect(page.getByText("No departures found")).toBeVisible();
});

test("uses ZUNO variants, ranges, contextual placement and explicit confirmation", async ({ page }) => {
  await page.goto("/tests/zuno.html?flex");
  const tabs = page.getByRole("tablist", { name: "Departure views" });
  await expect(tabs).toHaveClass(/border-b/);
  await expect(tabs.getByRole("tab", { name: "Archive" })).toBeDisabled();
  await tabs.getByRole("tab", { name: "Settings" }).click();
  const minimum = page.getByRole("slider", { name: "Minimum" });
  await minimum.press("ArrowRight");
  await expect(minimum).toHaveAttribute("aria-valuenow", "11");
  await expect(page.getByRole("slider", { name: "Maximum" })).toHaveAttribute("aria-valuenow", "30");
  await expect(page.getByRole("heading", { name: "No drafts yet" })).toBeVisible();
  await page.getByRole("button", { name: "More details" }).click();
  const popover = page.getByRole("dialog", { name: "More details" });
  await expect(popover).toHaveAttribute("data-side", "right");
  await popover.getByRole("button", { name: "Dismiss details" }).click();
  await expect(popover).toBeHidden();
  const code = page.getByRole("textbox", { name: "Dispatch code" });
  await code.press("Enter");
  await expect(code).toHaveAccessibleDescription("Enter a code");
  await expect(page.getByText("Code accepted")).toBeHidden();
  await code.fill("AX");
  await code.press("Enter");
  await expect(page.getByText("Code accepted")).toBeVisible();
  await page.getByRole("button", { name: "Review dispatch" }).click();
  const alert = page.getByRole("alertdialog", { name: "Confirm dispatch" });
  await expect(alert.getByRole("button", { name: "Back" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(alert).toBeHidden();
  await expect(page.getByText("Dispatch reviewed")).toBeVisible();
});

test("validates native selects consistently and clears a search to the declared all value", async ({ page }) => {
  await page.goto("/tests/zuno.html?robust");
  const form = page.getByRole("form", { name: "Required selections" });
  const priority = form.getByRole("combobox", { name: "Default priority" });
  const branch = form.getByRole("combobox", { name: "Branch" });
  const submit = form.getByRole("button", { name: "Validate selections" });
  await expect(priority).toHaveValue("normal");
  await submit.click();
  await expect(branch).toBeFocused();
  await expect(branch).toHaveAccessibleDescription("Choose an available branch");
  await expect(priority).not.toHaveAttribute("aria-invalid", "true");
  await expect(form.getByText("Selection accepted")).toBeHidden();
  await branch.selectOption("n");
  await submit.click();
  await expect(form.getByText("Selection accepted")).toBeVisible();
  await expect(form.getByRole("alert")).toHaveCount(0);
  const product = page.getByRole("combobox", { name: "Product" });
  await expect(product).toHaveValue("Plato");
  await page.getByRole("button", { name: "Clear product filter" }).click();
  await expect(product).toHaveValue("All products");
  await expect(page.getByRole("button", { name: "Clear product filter" })).toHaveCount(0);
  await expect(branch).toHaveValue("n");
  await expect(page.getByRole("button", { name: "Archive" })).toBeDisabled();
});

test("sorts, selects and pages repeated rows while keeping their drafts", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.goto("/tests/zuno.html?robust");
  await expect(page.locator(".audit-span")).toHaveCSS("grid-column-end", "span 2");
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(page.locator(".audit-span")).toHaveCSS("grid-column-end", "span 1");
  await page.getByRole("button", { name: "More about trains" }).click();
  await expect(page.getByRole("button", { name: "Book train" })).toBeVisible();
  const table = page.getByRole("table", { name: "Movements" });
  const track = table.getByRole("columnheader", { name: "Track" });
  const pager = page.getByRole("navigation", { name: "Movement pages" });
  const note = table.getByRole("textbox", { name: "Row note" });
  await expect(table.getByRole("rowheader", { name: "Riverfront" })).toBeVisible();
  await note.fill("Riverfront draft");
  await track.getByRole("button").click();
  await expect(track).toHaveAttribute("aria-sort", "ascending");
  await expect(table.getByRole("rowheader", { name: "North Station" })).toBeVisible();
  const checkbox = table.getByRole("checkbox", { name: "Select row North Station" });
  await checkbox.press("Space");
  await expect(checkbox).toBeChecked();
  await pager.getByRole("button", { name: "Next" }).click();
  await expect(table.getByRole("rowheader", { name: "Airport" })).toBeVisible();
  await pager.getByRole("button", { name: "Next" }).click();
  await expect(table.getByRole("rowheader", { name: "Riverfront" })).toBeVisible();
  await expect(note).toHaveValue("Riverfront draft");
  await page.getByRole("button", { name: "Clear chosen" }).click();
  await pager.getByRole("button", { name: "Previous" }).click();
  await pager.getByRole("button", { name: "Previous" }).click();
  await expect(checkbox).not.toBeChecked();
  await expect(page.getByRole("group", { name: "Chosen rows" })).toBeHidden();
});

test("uses ZUNO dates, popup selection, command palette, sheet and notifications", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", error => errors.push(error));
  await page.goto("/tests/zuno.html?registry");
  await expect(page.getByRole("heading", { name: "Control registry" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Location" }).getByText("Reports")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".test-direction")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("img", { name: "Checked icon" })).toBeVisible();
  await page.getByRole("group", { name: "Calendar days" }).getByRole("button", { name: /December 12/ }).click();
  await page.getByRole("button", { name: "Choose day" }).click();
  const datePicker = page.getByRole("dialog", { name: "Date picker calendar" });
  await datePicker.getByRole("button", { name: /December 12/ }).click();
  await expect(datePicker).toBeHidden();
  await expect(page.getByRole("button", { name: "Choose day" })).toContainText("Dec 12, 2026");
  await page.getByRole("button", { name: "Choose interval" }).click();
  const range = page.getByRole("dialog", { name: "Range calendar" });
  await range.getByRole("button", { name: /December 12/ }).click();
  await range.getByRole("button", { name: /December 14/ }).click();
  await expect(range).toBeHidden();
  const select = page.getByRole("combobox", { name: "Styled select" });
  await select.click();
  await page.getByRole("option", { name: "North" }).click();
  await expect(select).toContainText("North");
  await expect(page.getByRole("textbox", { name: "Freight cost" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Character 4 of 4" })).toBeVisible();
  await page.getByRole("button", { name: "Open palette" }).click();
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeHidden();
  await page.getByRole("button", { name: "Open sheet" }).click();
  const sheet = page.getByRole("dialog", { name: "Sheet detail" });
  await expect(sheet.getByText("Sheet panel")).toBeVisible();
  await sheet.getByRole("button", { name: "Close sheet" }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("button", { name: "Show notification" }).click();
  const toast = page.getByRole("dialog", { name: "Notice delivered" });
  await toast.hover();
  await toast.getByRole("button", { name: "Dismiss notice" }).click();
  await expect(page.getByText("Notice delivered")).toBeHidden();
  expect(errors).toEqual([]);
});

test("renders compound ZUNO blocks and executes local controls", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors: Error[] = [];
  page.on("pageerror", error => errors.push(error));
  await page.goto("/tests/zuno.html?registry");
  for (const content of ["Clustered content", "Connection available", "23 shipments", "Carrier",
    "Responsive card", "Draft saved", "Details area", "Ready", "Arrived", "North office", "Scrollable label"]) {
    await expect(page.getByText(content, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("table", { name: "Comparison" })).toBeVisible();
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByRole("textbox", { name: "Password" })).toHaveValue("secret");
  await page.getByRole("button", { name: "Clear shipments" }).click();
  await expect(page.getByRole("searchbox", { name: "Search shipments" })).toHaveValue("");
  await page.getByRole("button", { name: "Copy tracking code" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("NORTH-1");
  await page.getByRole("button", { name: "Confirm an action" }).click();
  await page.getByRole("alertdialog", { name: "Confirm shipment" }).getByRole("button", { name: "Ship now" }).click();
  await expect(page.getByText("Shipment confirmed")).toBeVisible();
  const stepper = page.getByRole("navigation", { name: "Delivery progress" });
  await stepper.getByRole("button", { name: /Complete/ }).click();
  await expect(stepper.getByText("Complete", { exact: true }).locator("..")).toHaveAttribute("aria-current", "step");
  expect(errors).toEqual([]);
});
