import { expect, test, type Page } from "@playwright/test";

async function rejectAndWaitForErrorDispatch(page: Page, message: string) {
  await page.evaluate(async message => {
    const fixture = window as unknown as {
      holdErrorTimers(): Promise<void>;
      rejectSave(error: Error): void;
      releaseErrorTimers(): Promise<void>;
    };
    const queued = fixture.holdErrorTimers();
    fixture.rejectSave(new Error(message));
    await queued;
    await fixture.releaseErrorTimers();
  }, message);
}

test("React callbacks captured at mount use the latest data and spec of a retained row", async ({ page }) => {
  await page.goto("/tests/collections.html?react&object&stableCallbacks");
  const first = page.getByRole("textbox", { name: "First" });
  const receipt = page.locator("output");
  await first.fill("initial draft");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(receipt).toHaveText(JSON.stringify({ id: 1, text: "initial draft" }));

  await page.getByRole("button", { name: "Reverse" }).click();
  await expect(page.getByRole("textbox").first()).toHaveAccessibleName("Second");
  await first.fill("updated draft");
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect(receipt).toHaveText(JSON.stringify({ id: 1, text: "updated draft" }));

  await first.press("Shift+F5");
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect(receipt).toHaveText(JSON.stringify({ id: 1, text: "First" }));
});

test("React keeps a pending save when its host wrapper changes", async ({ page }) => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const requests: unknown[] = [];
  await page.route("**/fixture/change", async route => {
    requests.push(route.request().postDataJSON());
    await pending;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network");
  const field = page.getByRole("textbox", { name: "First" });
  const save = page.getByRole("button", { name: "Save" }).first();
  const status = page.getByRole("status", { name: "Save status" }).first();
  try {
    await field.fill("approved");
    await save.click();
    await expect(status).toHaveText("pending");
    await field.press("F12");
    await expect(page.locator("article")).toBeVisible();
    await expect(field).toHaveValue("approved");
    await expect(status).toHaveText("pending");
    await save.click();
    await field.press("F1");
    await expect(page.getByRole("article", { name: "Collapsed form" })).toBeAttached();
    await expect(field).toHaveCount(0);
  } finally {
    finish();
  }
  await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
  await page.keyboard.press("F5");
  await expect(field).toHaveValue("approved");
  await expect(status).toHaveText("success");
  expect(requests).toEqual([{ id: 1, text: "approved" }]);
});

for (const renderer of ["native", "react"]) {
  test(`${renderer} validates new actions and conditions against each preserved row draft`, async ({ page }) => {
    await page.goto(`/tests/collections.html?${renderer}&object`);
    const second = page.getByRole("textbox", { name: "Second" });
    await second.fill("accepted draft");
    await second.press("Shift+F5");
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("repeat[number:2].children[2].on.press.args.text");
    await expect(alert).toContainText("state.form.selection");
    await second.press("Alt+F5");
    await expect(alert).toContainText("repeat[number:2].children[2].conditions.disabled");
    await expect(second).toHaveValue("accepted draft");
    const first = page.getByRole("textbox", { name: "First" });
    await first.fill("first after rollback");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "first after rollback" }));
    await page.getByRole("button", { name: "Save" }).last().click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 2, text: "accepted draft" }));
  });

  test(`${renderer} preserves a nullable note in an object draft across identical revisions`, async ({ page }) => {
    await page.goto(`/tests/collections.html?${renderer}&object`);
    const field = page.getByRole("textbox", { name: "First" });
    await field.fill("deliver after six");
    for (let revision = 0; revision < 2; revision++) {
      await field.press("F5");
      await expect(field).toHaveValue("deliver after six");
    }
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "deliver after six" }));
  });
}

test("React isolates an accepted edit from a reused mutable buffer", async ({ page }) => {
  await page.goto("/tests/collections.html?react&object&mutable");
  const first = page.getByRole("textbox", { name: "First" });
  await first.fill("accepted");
  await page.getByRole("button", { name: "Reject edit" }).first().click();
  await expect(page.getByRole("alert")).toContainText("state.form.draft");
  await expect(first).toHaveValue("accepted");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "accepted" }));
});

test("a mount-only editor keeps typing in the same control when a sibling appears", async ({ page }) => {
  await page.goto("/tests/collections.html?native&object&composite");
  const field = page.getByRole("textbox", { name: "Second" });
  await field.focus();
  await page.keyboard.type("AC");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("B");
  await expect(field).toHaveValue("ABC");
  await expect(field).toBeFocused();
  expect(await field.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(2);
  await expect(page.getByRole("textbox", { name: "Reason" })).toHaveValue("");
});

test("typing in a mount-only composite field keeps its focus and caret", async ({ page }) => {
  await page.goto("/tests/collections.html?native&object");
  const field = page.getByRole("textbox", { name: "Second" });
  await field.focus();
  await page.keyboard.type("AC");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("B");
  await expect(field).toHaveValue("ABC");
  await expect(field).toBeFocused();
  expect(await field.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(2);
});

for (const [phase, key, diagnostic] of [
  ["render", "F7", "Preview render failed"],
  ["layout", "F9", "Widget setup failed"],
] as const) {
  test(`React restores editable row drafts and a pending action after a ${phase} error`, async ({ page }) => {
    let respond!: () => void;
    const response = new Promise<void>(resolve => { respond = resolve; });
    const writes: unknown[] = [];
    await page.route("**/fixture/change", async route => {
      writes.push(route.request().postDataJSON());
      await response;
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto("/tests/collections.html?react&network");
    const first = page.getByRole("textbox", { name: "First" });
    const second = page.getByRole("textbox", { name: "Second" });
    const status = page.getByRole("status", { name: "Save status" }).first();
    await first.fill("A");
    await second.fill("B");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(status).toHaveText("pending");
    await second.press(key);
    await expect(page.getByRole("alert")).toContainText(diagnostic);
    await expect(first).toHaveValue("A");
    await expect(second).toHaveValue("B");
    respond();
    await expect(status).toHaveText("success");
    await second.fill("B after recovery");
    await page.getByRole("button", { name: "Save" }).last().click();
    await expect(page.locator("output")).toContainText("B after recovery");
    expect(writes).toEqual([{ id: 1, text: "A" }, { id: 2, text: "B after recovery" }]);
    await second.press("F2");
    await expect(page.locator("section > div > :last-child")).toHaveText("Filter");
    await expect(second).toHaveValue("B after recovery");
  });
}

test("React preserves the form when the accepted spec object returns before its data", async ({ page }) => {
  await page.goto("/tests/collections.html?react");
  const first = page.getByRole("textbox", { name: "First" });
  await first.fill("draft from A");
  await first.press("F4");
  await expect(page.getByRole("alert")).toContainText("Missing");
  await first.press("F11");
  await expect(page.getByRole("alert")).toContainText("Expected an array of records");
  await expect(first).toBeFocused();
  await expect(first).toHaveValue("draft from A");
  await page.getByRole("button", { name: "Reverse" }).click();
  await expect(page.getByRole("textbox").first()).toHaveAccessibleName("Second");
  await expect(first).toHaveValue("draft from A");
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "draft from A" }));
});

test("React retries the same spec when the missing input arrives", async ({ page }) => {
  await page.goto("/tests/collections.html?react");
  const first = page.getByRole("textbox", { name: "First" });
  await first.fill("keep this draft");
  await first.press("F8");
  await expect(page.getByRole("alert")).not.toBeEmpty();
  await expect(page.getByRole("heading", { name: "Filter" })).toHaveCount(1);
  await page.getByRole("button", { name: "Reverse" }).click();
  await expect(page.getByRole("heading", { name: "Filter" })).toHaveCount(2);
  await expect(page.getByRole("textbox").first()).toHaveAccessibleName("Second");
  await expect(first).toHaveValue("keep this draft");
});

test("React keeps the latest accepted data and actions when a revision replaces its inputs", async ({ page }) => {
  await page.goto("/tests/collections.html?react");
  await page.getByRole("button", { name: "Reverse" }).click();
  const input = page.getByRole("textbox").first();
  await expect(input).toHaveAccessibleName("Second");
  await input.fill("draft for second");
  await input.press("F4");
  await expect(page.getByRole("alert")).toContainText("Missing");
  await expect(input).toBeFocused();
  await expect(input).toHaveAccessibleName("Second");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 2, text: "draft for second" }));
  await input.press("F2");
  await expect(page.locator("section > div > :last-child")).toHaveText("Filter");
  await expect(input).toHaveValue("draft for second");
});

for (const renderer of ["native", "react"]) {
  test(`${renderer} revises a focused text field to a number field`, async ({ page }) => {
    await page.goto(`/tests/collections.html?${renderer}`);
    const text = page.getByRole("textbox", { name: "First" });
    await text.fill("12345");
    await text.press("Home");
    await text.press("Shift+ArrowRight");
    await text.press("F10");
    const number = page.getByRole("spinbutton", { name: "First" });
    await expect(number).toBeFocused();
    await expect(number).toHaveValue("12345");
    await expect(page.getByRole("alert")).toBeEmpty();
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "12345" }));
  });

  test(`${renderer} uses the same keyed collection spec and dispatches only the edited record`, async ({ page }) => {
    await page.goto(`/tests/collections.html?${renderer}`);
    const first = page.getByRole("textbox", { name: "First" });
    const second = page.getByRole("textbox", { name: "Second" });
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeDisabled();
    await first.fill("A");
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeEnabled();
    await expect(page.getByRole("button", { name: "Save" }).last()).toBeDisabled();
    await second.fill("B");
    await page.getByRole("button", { name: "Reverse" }).click();
    await expect(page.getByRole("textbox").first()).toHaveAccessibleName("Second");
    await expect(first).toHaveValue("A");
    await expect(second).toHaveValue("B");
    await expect(page.locator("output")).toBeEmpty();
    await page.getByRole("button", { name: "Save" }).last().click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "A" }));
  });
}

for (const renderer of ["native", "react"]) {
  test(`${renderer} preserves the active keyed editor through a revision and rejects an invalid revision`, async ({ page }) => {
    await page.goto(`/tests/collections.html?${renderer}`);
    const input = page.getByRole("textbox", { name: "First" });
    const requests: string[] = [];
    page.on("request", request => {
      if (["fetch", "xhr"].includes(request.resourceType())) requests.push(request.url());
    });
    await input.fill("Rejected");
    await expect(page.getByText("Rejection reason required").first()).toBeVisible();
    await input.press("Home");
    await input.press("Shift+ArrowRight");
    await expect(page.locator("section > div > :first-child")).toHaveText("Filter");
    await input.press("F2");
    await expect(page.locator("section > div > :last-child")).toHaveText("Filter");
    await expect(input).toBeFocused();
    expect(await input.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd])).toEqual([0, 1]);
    await input.press("F4");
    await expect(page.getByRole("alert")).toContainText("Missing");
    await expect(input).toHaveValue("Rejected");
    await input.press("F6");
    await expect(page.getByRole("alert")).toContainText("Unsupported catalog version");
    await expect(input).toHaveValue("Rejected");
    await input.press("Tab");
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("output")).toContainText("Rejected");
    await page.keyboard.press("F3");
    await expect(input).toHaveCount(0);
    await page.keyboard.press("F5");
    await expect(input).toHaveValue("");
    await expect(page.getByText("Rejection reason required").first()).toBeHidden();
    expect(requests).toEqual([]);
  });
}

for (const renderer of ["native", "react"]) {
  test(`${renderer} keeps a confirmed save when a conflicting action leaves its shared status field`, async ({ page }) => {
    const saves: { text: string; key: string }[] = [];
    await page.route("**/fixture/change", async route => {
      const { text } = route.request().postDataJSON() as { text: string };
      if (text === "reject") {
        await route.fulfill({ status: 409 });
        return;
      }
      saves.push({ text, key: route.request().headers()["idempotency-key"]! });
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network&sharedStatus`);
    const field = page.getByRole("textbox", { name: "First" });
    const status = page.locator('[data-slot="saving"]').first();
    const save = page.getByRole("button", { name: "Save" }).first();
    await field.fill("approved");
    await save.click();
    await expect(status).toHaveText("success");

    await page.getByRole("button", { name: "Reject" }).first().click();
    await expect(status).toHaveText("conflict");
    await field.press("Control+F5");
    await expect(page.locator('[data-slot="alternateStatus"]').first()).toHaveText("idle");
    await save.click();
    await expect(status).toHaveText("success");

    await field.fill("updated approval");
    await save.click();
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "updated approval" }));
    expect(saves.map(({ text }) => text)).toEqual(["approved", "updated approval"]);
    expect(saves[0]!.key).toBeTruthy();
    expect(saves[1]!.key).not.toBe(saves[0]!.key);
  });

  test(`${renderer} keeps a confirmed retry on both buttons when their status fields split`, async ({ page }) => {
    const keys: string[] = [];
    const writes = new Set<string>();
    await page.route("**/fixture/change", async route => {
      const key = route.request().headers()["idempotency-key"]!;
      keys.push(key);
      writes.add(key);
      if (keys.length === 1) await route.abort("failed");
      else await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network&sharedStatus=retry`);
    const field = page.getByRole("textbox", { name: "First" });
    const original = page.locator('[data-slot="saving"]').first();
    const alternate = page.locator('[data-slot="alternateStatus"]').first();
    const save = page.getByRole("button", { name: "Save" }).first();
    const retry = page.getByRole("button", { name: "Retry" }).first();

    await field.fill("approved");
    await save.click();
    await expect(original).toHaveText("error");
    await retry.click();
    await expect(original).toHaveText("success");
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);

    await field.press("Control+F5");
    await expect(alternate).toHaveText("idle");
    await retry.click();
    await expect(alternate).toHaveText("success");
    await save.click();
    await expect(original).toHaveText("success");
    expect(keys).toEqual([keys[0], keys[0]]);
    expect(writes.size).toBe(1);
  });

  test(`${renderer} keeps the only confirmed write when a field with a conflict rejoins it`, async ({ page }) => {
    const writes = new Set<string>();
    let requests = 0;
    await page.route("**/fixture/change", async route => {
      if (++requests === 1) {
        await route.fulfill({ status: 409 });
        return;
      }
      writes.add(route.request().headers()["idempotency-key"]!);
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network&sharedStatus=retry`);
    const field = page.getByRole("textbox", { name: "First" });
    const original = page.locator('[data-slot="saving"]').first();
    const alternate = page.locator('[data-slot="alternateStatus"]').first();
    const save = page.getByRole("button", { name: "Save" }).first();

    await field.fill("approved");
    await save.click();
    await expect(original).toHaveText("conflict");
    await field.press("Control+F5");
    await expect(alternate).toHaveText("idle");
    await page.getByRole("button", { name: "Retry" }).first().click();
    await expect(alternate).toHaveText("success");
    await field.press("F5");
    await expect(alternate).toHaveCount(0);

    await save.click();
    await expect(original).toHaveText("success");
    expect(requests).toBe(2);
    expect(writes.size).toBe(1);
  });

  for (const usedSeparateField of [false, true]) {
    test(`${renderer} saves again after rejoining fields ${usedSeparateField ? "with both receipts visible" : "with an unused separate field"}`, async ({ page }) => {
      const writes = new Map<string, string>();
      let requests = 0;
      await page.route("**/fixture/change", async route => {
        const key = route.request().headers()["idempotency-key"]!;
        const { text } = route.request().postDataJSON() as { text: string };
        if (!writes.has(key)) writes.set(key, text);
        if (++requests === 1) await route.abort("failed");
        else await route.fulfill({ status: 200, body: "{}" });
      });
      await page.goto(`/tests/collections.html?${renderer}&network&sharedStatus=retry`);
      const field = page.getByRole("textbox", { name: "First" });
      const original = page.locator('[data-slot="saving"]').first();
      const alternate = page.locator('[data-slot="alternateStatus"]').first();
      const receipt = page.locator("output");
      const save = page.getByRole("button", { name: "Save" }).first();
      const retry = page.getByRole("button", { name: "Retry" }).first();

      await field.fill("approved");
      await save.click();
      await expect(original).toHaveText("error");
      await retry.click();
      await expect(original).toHaveText("success");
      await field.press("Control+F5");
      await expect(alternate).toHaveText("idle");
      if (usedSeparateField) {
        await retry.click();
        await expect(alternate).toHaveText("success");
      }
      expect(requests).toBe(2);
      await field.press("F5");
      await expect(alternate).toHaveCount(0);

      await field.fill("revised");
      await save.click();
      await expect(receipt).toHaveText(JSON.stringify({ id: 1, text: "revised" }));
      await field.fill("approved");
      await retry.click();
      await expect(receipt).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
      expect([...writes.values()]).toEqual(["approved", "revised", "approved"]);
      expect(requests).toBe(4);
    });
  }

  for (const [failure, flags, diagnostic] of [
    ["renamed field renders pending", "", "Pending status render failed"],
    ["previous field renders idle", "&reuseStatus&rejectIdle", "Idle status render failed"],
  ] as const) {
    test(`${renderer} rejects a status transfer when the ${failure} and throws`, async ({ page }) => {
      const writes: unknown[] = [];
      let confirmWrite!: () => void;
      const response = new Promise<void>(resolve => { confirmWrite = resolve; });
      await page.route("**/fixture/change", async route => {
        writes.push(route.request().postDataJSON());
        await response;
        await route.fulfill({ status: 200, body: "{}" });
      });
      await page.goto(`/tests/collections.html?${renderer}&network${flags}`);
      const field = page.getByRole("textbox", { name: "First" });
      const save = page.getByRole("button", { name: "Save" }).first();
      const status = page.getByRole("status", { name: "Save status" }).first();
      try {
        await field.fill("approved");
        await save.click();
        await expect(status).toHaveText("pending");
        await field.press("Control+Alt+F5");
        await expect(page.getByRole("alert")).toContainText(diagnostic);
        await expect(page.getByRole("button", { name: "Preview" })).toHaveCount(0);
        await expect(status).toHaveAttribute("data-slot", "saving");
        await expect(status).toHaveText("pending");
        await expect(field).toHaveValue("approved");
        await save.click();
        confirmWrite();
        await expect(status).toHaveText("success");
        await save.click();
        await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
        expect(writes).toEqual([{ id: 1, text: "approved" }]);
      } finally {
        confirmWrite();
      }
    });
  }

  test(`${renderer} moves a pending save and frees its previous status field`, async ({ page }) => {
    let writes = 0;
    let confirmWrite!: () => void;
    const response = new Promise<void>(resolve => { confirmWrite = resolve; });
    await page.route("**/fixture/change", async route => {
      writes++;
      await response;
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network&reuseStatus`);
    const field = page.getByRole("textbox", { name: "First" });
    const status = page.getByRole("status", { name: "Save status" });
    const previousStatus = status.and(page.locator('[data-slot="saving"]')).first();
    try {
      await field.fill("approved");
      await page.getByRole("button", { name: "Save" }).first().click();
      await expect(status.first()).toHaveText("pending");
      await expect.poll(() => writes).toBe(1);

      await field.press("Control+Shift+F5");
      await expect(page.getByRole("alert")).toContainText("state.form.selection");
      await expect(status.first()).toHaveAttribute("data-slot", "saving");
      await expect(status.first()).toHaveText("pending");
      await field.press("Control+F5");
      await expect(status.first()).toHaveAttribute("data-slot", "saving2");
      await expect(status.first()).toHaveText("pending");
      await expect(previousStatus).toHaveText("idle");
      await expect(status.last()).toHaveText("idle");
      confirmWrite();
      await expect(status.first()).toHaveText("success");
      await expect(previousStatus).toHaveText("idle");
      await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
      expect(writes).toBe(1);
      await page.getByRole("button", { name: "Preview" }).first().click();
      await expect(previousStatus).toHaveText("success");
      expect(writes).toBe(2);
    } finally {
      confirmWrite();
    }
  });

  for (const loss of ["before removal", "while removed"]) {
    test(`${renderer} retries with the same key after removing the status field and losing the response ${loss}`, async ({ page }) => {
      const keys: string[] = [];
      const writes = new Set<string>();
      let loseResponse!: () => void;
      const lost = new Promise<void>(resolve => { loseResponse = resolve; });
      await page.route("**/fixture/change", async route => {
        const key = route.request().headers()["idempotency-key"]!;
        keys.push(key);
        writes.add(key);
        if (keys.length === 1) {
          await lost;
          await route.abort("failed");
        } else {
          await route.fulfill({ status: 200, body: "{}" });
        }
      });
      await page.goto(`/tests/collections.html?${renderer}&network`);
      const field = page.getByRole("textbox", { name: "First" });
      const status = page.getByRole("status", { name: "Save status" });
      const save = page.getByRole("button", { name: "Save" });
      const alert = page.getByRole("alert");
      try {
        await field.fill("approved");
        await save.first().click();
        await expect(status.first()).toHaveText("pending");
        await expect.poll(() => writes.size).toBe(1);
        if (loss === "before removal") {
          loseResponse();
          await expect(status.first()).toHaveText("error");
        }
        await field.press("Shift+F9");
        await expect(status).toHaveCount(0);
        await expect(save).toHaveCount(0);
        loseResponse();
        await expect(alert).toContainText("Failed to fetch");
        await field.press("F5");
        await expect(field).toHaveValue("approved");
        await save.first().click();
        await expect(status.first()).toHaveText("success");
        await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
        expect(keys[0]).toBeTruthy();
        expect(keys).toEqual([keys[0], keys[0]]);
        expect(writes.size).toBe(1);
      } finally {
        loseResponse();
      }
    });
  }

  for (const confirmation of ["before removal", "while removed", "after restoration"]) {
    const restoresPending = confirmation === "after restoration";
    const title = restoresPending ? "restores pending before the save responds" : `keeps a save confirmed ${confirmation} of its status field`;
    test(`${renderer} ${title}`, async ({ page }) => {
      const keys: string[] = [];
      const writes = new Set<string>();
      let confirmWrite!: () => void;
      const firstResponse = new Promise<void>(resolve => { confirmWrite = resolve; });
      await page.route("**/fixture/change", async route => {
        const key = route.request().headers()["idempotency-key"]!;
        keys.push(key);
        writes.add(key);
        if (keys.length === 1) await firstResponse;
        await route.fulfill({ status: 200, body: "{}" });
      });
      await page.goto(`/tests/collections.html?${renderer}&network`);
      const field = page.getByRole("textbox", { name: "First" });
      const status = page.getByRole("status", { name: "Save status" });
      const save = page.getByRole("button", { name: "Save" });
      try {
        await field.fill("approved");
        await save.first().click();
        await expect(status.first()).toHaveText("pending");
        await expect.poll(() => writes.size).toBe(1);
        if (confirmation === "before removal") {
          confirmWrite();
          await expect(status.first()).toHaveText("success");
        }
        await field.press("Shift+F9");
        await expect(status).toHaveCount(0);
        await expect(save).toHaveCount(0);
        if (!restoresPending) {
          confirmWrite();
          await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
        }

        await field.press("Control+Shift+F9");
        await expect(page.getByRole("heading", { name: "Filter" })).toHaveCount(2);
        await expect(status).toHaveCount(0);
        if (restoresPending) {
          await field.press("Alt+Shift+F5");
          await expect(page.getByRole("alert")).toContainText("Pending status render failed");
          await expect(page.getByRole("heading", { name: "Filter" })).toHaveCount(2);
          await expect(status).toHaveCount(0);
        }
        await field.press("F5");
        await expect(field).toHaveValue("approved");
        if (restoresPending) await expect(status.first()).toHaveText("pending");
        await save.first().click();
        confirmWrite();
        await expect(status.first()).toHaveText("success");
        await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
        expect(keys).toHaveLength(1);
        expect(keys[0]).toBeTruthy();
        expect(writes.size).toBe(1);
      } finally {
        confirmWrite();
      }
    });
  }

  for (const rejection of ["unsupported argument", "conflict"]) {
    test(`${renderer} keeps the confirmed save after a later ${rejection}`, async ({ page }) => {
      if (rejection === "conflict") await page.addInitScript(() => {
        const fetch = window.fetch.bind(window);
        window.fetch = async (resource, init) => {
          if (resource === "/fixture/change" && JSON.parse(String(init?.body)).text === "denied") {
            throw Object.assign(new Error("Revision conflict"), { code: "CONFLICT" });
          }
          return fetch(resource, init);
        };
      });
      const keys: string[] = [];
      await page.route("**/fixture/change", async route => {
        keys.push(route.request().headers()["idempotency-key"]!);
        await route.fulfill({ status: 200, body: "{}" });
      });
      const unsupported = rejection === "unsupported argument";
      await page.goto(`/tests/collections.html?${renderer}&network${unsupported ? "&object&map&invalidArgs" : ""}`);
      const field = page.getByRole("textbox", { name: "First" });
      const status = page.getByRole("status", { name: "Save status" }).first();
      const save = page.getByRole("button", { name: "Save" }).first();
      await field.fill("approved");
      await save.click();
      await expect(status).toHaveText("success");
      expect(keys[0]).toBeTruthy();

      await field.fill(unsupported ? "invalid" : "denied");
      await save.click();
      await expect(status).toHaveText(unsupported ? "error" : "conflict");
      if (unsupported) await expect(page.getByRole("alert")).toContainText("Unsupported tracked action argument");
      expect(keys).toHaveLength(1);

      await field.fill("approved");
      await save.click();
      await expect(status).toHaveText("success");
      expect(keys).toHaveLength(1);
    });
  }

  for (const renameStatus of [false, true]) {
    test(`${renderer} saves a fresh write after losing a receipt${renameStatus ? " and changing status fields" : ""}`, async ({ page }) => {
      const keys = new Set<string>();
      let stored = "";
      let loseResponse = true;
      await page.route("**/fixture/change", async route => {
        const key = route.request().headers()["idempotency-key"]!;
        const { text } = route.request().postDataJSON() as { text: string };
        if (!keys.has(key)) {
          keys.add(key);
          stored = text;
        }
        if (text === "revised" && loseResponse) {
          loseResponse = false;
          await route.abort("failed");
        } else await route.fulfill({ status: 200, body: "{}" });
      });
      await page.goto(`/tests/collections.html?${renderer}&network`);
      const field = page.getByRole("textbox", { name: "First" });
      const save = page.getByRole("button", { name: "Save" }).first();
      const status = page.getByRole("status", { name: "Save status" }).first();
      await field.fill("approved");
      await save.click();
      await expect(status).toHaveText("success");
      expect(stored).toBe("approved");
      await field.fill("revised");
      await save.click();
      await expect(status).toHaveText("error");
      expect(stored).toBe("revised");
      expect(keys.size).toBe(2);

      if (renameStatus) {
        await field.press("Control+F5");
        await expect(status).toHaveText("idle");
      }
      await field.fill("approved");
      await save.click();
      await expect(status).toHaveText("success");
      expect(stored).toBe("approved");
      expect(keys.size).toBe(3);
      await save.click();
      await expect(status).toHaveText("success");
      expect(keys.size).toBe(3);

      if (renameStatus) await field.press("F5");
      await field.fill("revised");
      await save.click();
      await expect(status).toHaveText("success");
      expect(stored).toBe("revised");
      expect(keys.size).toBe(4);
    });
  }

  test(`${renderer} coalesces double submits and identifies each Map payload`, async ({ page }) => {
    const keys: string[] = [];
    const records = new Map<string, unknown>();
    let loseResponse!: () => void;
    const lost = new Promise<void>(resolve => { loseResponse = resolve; });
    await page.route("**/fixture/change", async route => {
      const key = route.request().headers()["idempotency-key"]!;
      keys.push(key);
      if (!records.has(key)) records.set(key, route.request().postDataJSON());
      if (keys.length === 1) {
        await lost;
        await route.abort("failed");
      } else {
        await route.fulfill({ status: 200, body: "{}" });
      }
    });
    await page.goto(`/tests/collections.html?${renderer}&object&map&network`);
    const status = page.getByRole("status", { name: "Save status" });
    const field = page.getByRole("textbox", { name: "First" });
    await field.fill("approved");
    const button = page.getByRole("button", { name: "Save" }).first();
    await button.dblclick();
    await expect(status.first()).toHaveText("pending");
    await expect(status.last()).toHaveText("idle");
    await expect.poll(() => keys.length).toBe(1);
    loseResponse();
    await expect(status.first()).toHaveText("error");
    await field.fill("revised");
    await button.press("Enter");
    await expect(status.first()).toHaveText("success");
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: { choice: "revised" } }));
    await field.fill("approved");
    await button.press("Enter");
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: { choice: "approved" } }));
    expect(keys).toHaveLength(3);
    expect(keys[0]).toBeTruthy();
    expect(records.size).toBe(3);
    expect([...records.values()]).toEqual([
      { id: 1, text: { choice: "approved" } }, { id: 1, text: { choice: "revised" } }, { id: 1, text: { choice: "approved" } },
    ]);
  });
}

test("a tracked action retries the same UUID on a non-secure HTTP origin", async ({ page, baseURL }) => {
  const keys: string[] = [];
  await page.route("http://unfol.test/**", async route => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname === "/fixture/change") {
      keys.push(route.request().headers()["idempotency-key"]!);
      await route.fulfill({ status: keys.length === 1 ? 503 : 200, body: "{}" });
    } else {
      const response = await route.fetch({ url: new URL(pathname + search, baseURL).href });
      await route.fulfill({ response });
    }
  });
  await page.goto("http://unfol.test/tests/collections.html?native&network");
  expect(await page.evaluate(() => [isSecureContext, typeof crypto.randomUUID])).toEqual([false, "undefined"]);
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const button = page.getByRole("button", { name: "Save" }).first();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await button.click();
  await expect(status).toHaveText("error");
  await button.click();
  await expect(status).toHaveText("success");
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(keys[1]).toBe(keys[0]);
});

test("an iframe conflict publishes conflict and a new submission receives a fresh key", async ({ page }) => {
  await page.goto("/tests/collections.html?native&network");
  const keys = await page.evaluateHandle(() => {
    const keys: string[] = [];
    const frame = document.body.appendChild(document.createElement("iframe"));
    const remote = frame.contentWindow as Window & typeof globalThis;
    const fetch = window.fetch;
    window.fetch = async (url, init) => {
      if (url !== "/fixture/change") return fetch(url, init);
      keys.push(new Headers(init?.headers).get("Idempotency-Key")!);
      if (keys.length === 1) throw Object.assign(new remote.Error("Revision conflict"), { code: "CONFLICT" });
      return new Response("{}");
    };
    return keys;
  });
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const button = page.getByRole("button", { name: "Save" }).first();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await button.click();
  await expect(status).toHaveText("conflict");
  await button.click();
  await expect(status).toHaveText("success");
  const sent = await keys.jsonValue();
  expect(sent).toHaveLength(2);
  expect(sent[1]).not.toBe(sent[0]);
});

for (const renderer of ["native", "react"]) {
  test(`${renderer} confirms one write when Save is double-clicked`, async ({ page }) => {
    const keys: string[] = [];
    await page.route("**/fixture/change", async route => {
      keys.push(route.request().headers()["idempotency-key"]!);
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network`);
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    const status = page.getByRole("status", { name: "Save status" }).first();
    await page.getByRole("button", { name: "Save" }).first().dblclick();
    await expect(status).toHaveText("success");
    expect(keys).toHaveLength(1);
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
  });

  test(`${renderer} keeps out-of-order saves scoped and writes once per row`, async ({ page }) => {
    const requests: { key: string; body: unknown }[] = [];
    const releases: (() => void)[] = [];
    await page.route("**/fixture/change", async route => {
      requests.push({ key: route.request().headers()["idempotency-key"]!, body: route.request().postDataJSON() });
      await new Promise<void>(resolve => releases.push(resolve));
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network`);
    await page.getByRole("textbox", { name: "First" }).fill("first write");
    await page.getByRole("textbox", { name: "Second" }).fill("second write");
    const saves = page.getByRole("button", { name: "Save" });
    await saves.first().click();
    await saves.last().click();
    await expect.poll(() => requests.length).toBe(2);
    const statuses = page.getByRole("status", { name: "Save status" });
    await expect(statuses.first()).toHaveText("pending");
    await expect(statuses.last()).toHaveText("pending");
    releases[1]!();
    await expect(statuses.last()).toHaveText("success");
    await expect(statuses.first()).toHaveText("pending");
    releases[0]!();
    await expect(statuses.first()).toHaveText("success");
    expect(requests).toHaveLength(2);
    expect(new Set(requests.map(request => request.key)).size).toBe(2);
    expect(requests.map(request => request.body)).toEqual([
      { id: 1, text: "first write" }, { id: 2, text: "second write" },
    ]);
  });

  test(`${renderer} confirms one write after a lost response and a retry`, async ({ page }) => {
    const keys: string[] = [];
    const writes = new Map<string, unknown>();
    await page.route("**/fixture/change", async route => {
      const key = route.request().headers()["idempotency-key"]!;
      keys.push(key);
      if (!writes.has(key)) writes.set(key, route.request().postDataJSON());
      if (keys.length === 1) await route.abort("failed");
      else await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network`);
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    const save = page.getByRole("button", { name: "Save" }).first();
    const status = page.getByRole("status", { name: "Save status" }).first();
    await save.click();
    await expect(status).toHaveText("error");
    await save.click();
    await expect(status).toHaveText("success");
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(writes.size).toBe(1);
  });

  test(`${renderer} uses a fresh key after a lost response when the host disables retries`, async ({ page }) => {
    const keys: string[] = [];
    const writes = new Set<string>();
    await page.route("**/fixture/change", async route => {
      const key = route.request().headers()["idempotency-key"]!;
      keys.push(key);
      writes.add(key);
      if (keys.length === 1) await route.abort("failed");
      else await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network&nonRetryable`);
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    const save = page.getByRole("button", { name: "Save" }).first();
    const status = page.getByRole("status", { name: "Save status" }).first();
    await save.click();
    await expect(status).toHaveText("error");
    await save.click();
    await expect(status).toHaveText("success");
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
    expect(writes.size).toBe(2);
  });
}

for (const renderer of ["native", "react"]) {
  test(`${renderer} preserves the registered host object as the action receiver`, async ({ page }) => {
    await page.route("**/fixture/change", route => route.fulfill({ status: 200, body: "{}" }));
    await page.goto(`/tests/collections.html?${renderer}&network&methodReceiver`);
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
  });

  test(`${renderer} keeps a confirmed non-retryable write when its event moves fields`, async ({ page }) => {
    const keys: string[] = [];
    const writes = new Map<string, unknown>();
    let releaseRetry!: () => void;
    const retryHeld = new Promise<void>(resolve => { releaseRetry = resolve; });
    await page.route("**/fixture/change", async route => {
      const key = route.request().headers()["idempotency-key"]!;
      keys.push(key);
      if (!writes.has(key)) writes.set(key, route.request().postDataJSON());
      if (keys.length === 1) {
        await retryHeld;
        await route.abort("failed");
      } else await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network&sharedStatus=retry&nonRetryable`);
    const field = page.getByRole("textbox", { name: "First" });
    const status = page.getByRole("status", { name: "Save status" }).first();
    const save = page.getByRole("button", { name: "Save" }).first();
    const retry = page.getByRole("button", { name: "Retry" }).first();
    await field.fill("approved");
    await retry.click();
    await expect(status).toHaveText("pending");
    await expect.poll(() => keys.length).toBe(1);
    releaseRetry();
    await expect(status).toHaveText("error");

    await save.click();
    await expect(status).toHaveText("success");
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
    expect(keys).toHaveLength(2);

    await field.press("Control+F5");
    const alternate = page.locator('[data-slot="alternateStatus"]').first();
    await expect(alternate).toHaveText("idle");
    await retry.click();
    await expect(alternate).toHaveText("success");
    expect(keys).toHaveLength(2);
    expect(writes.size).toBe(2);
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
  });
}

test("React does not cancel a save when Suspense hides the view", async ({ page }) => {
  const requests: string[] = [];
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    requests.push(route.request().headers()["idempotency-key"]!);
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const status = page.getByRole("status", { name: "Save status" }).first();
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(status).toHaveText("pending");
  await expect.poll(() => requests.length).toBe(1);

  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(page.getByText("Loading view…")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);

  // The write finishes while the view is hidden and must appear when it returns.
  release();
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseSaved?: boolean }).suspenseSaved ?? false)).toBe(true);
  await expect(page.getByText("Loading view…")).toBeVisible();
  await page.evaluate(() => (window as unknown as { suspense: { show(): void } }).suspense.show());
  await expect(page.getByText("Loading view…")).toBeHidden();
  await expect(status).toHaveText("success");
  await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
});

test("React cancels a pending save when the view is actually unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { unmount(): void } }).suspense.unmount());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels a pending save when a hidden view is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(page.getByText("Loading view…")).toBeVisible();
  await page.evaluate(() => (window as unknown as { suspense: { unmount(): void } }).suspense.unmount());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React does not report action errors after unmounting the view", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => {
    const fixture = window as unknown as { unmountView(): void; rejectSave(error: Error): void };
    fixture.unmountView();
    fixture.rejectSave(new Error("late rejection"));
  });
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React cancels a pending save when a hidden Activity view is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { suspense: { unmount(): void } }).suspense.unmount());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

for (const renderer of ["native", "react"]) {
  test(`${renderer} keeps a split non-retryable write when the event moves while pending`, async ({ page }) => {
    const keys: string[] = [];
    const writes = new Map<string, unknown>();
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const firstHeld = new Promise<void>(resolve => { releaseFirst = resolve; });
    const secondHeld = new Promise<void>(resolve => { releaseSecond = resolve; });
    await page.route("**/fixture/change", async route => {
      const key = route.request().headers()["idempotency-key"]!;
      keys.push(key);
      if (!writes.has(key)) writes.set(key, route.request().postDataJSON());
      if (keys.length === 1) {
        await firstHeld;
        await route.abort("failed");
      } else {
        await secondHeld;
        await route.fulfill({ status: 200, body: "{}" });
      }
    });
    await page.goto(`/tests/collections.html?${renderer}&network&sharedStatus=retry&nonRetryable`);
    const field = page.getByRole("textbox", { name: "First" });
    const status = page.getByRole("status", { name: "Save status" }).first();
    const retry = page.getByRole("button", { name: "Retry" }).first();
    const alternate = page.locator('[data-slot="alternateStatus"]').first();
    await field.fill("approved");
    await retry.click();
    await expect(status).toHaveText("pending");
    await expect.poll(() => keys.length).toBe(1);
    releaseFirst();
    await expect(status).toHaveText("error");

    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(status).toHaveText("pending");
    await expect.poll(() => keys.length).toBe(2);
    await field.press("Control+F5");
    await expect(alternate).toHaveText("idle");
    releaseSecond();
    await expect(status).toHaveText("success");
    await retry.click();
    await expect(alternate).toHaveText("success");
    expect(keys).toHaveLength(2);
    expect(writes.size).toBe(2);
    await expect(page.locator("output")).toHaveText(JSON.stringify({ id: 1, text: "approved" }));
  });
}

test("React cancels a pending save when a Shadow DOM view is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&shadow");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React keeps a pending save when its container is moved without unmounting", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.getByRole("button", { name: "Save" }).first();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await save.click();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { moveHost(connected: boolean): void }).moveHost(false));
  await expect(save).toBeHidden();
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { moveHost(connected: boolean): void }).moveHost(true));
  await expect(save).toBeVisible();
  release();
  await expect(status).toHaveText("success");
});

test("React reports an Activity error while the view is hidden", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&activity&lateReject");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await save.click();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  await page.evaluate(() => (window as unknown as { rejectSave(error: Error): void }).rejectSave(new Error("hidden failure")));
  await expect(page.getByRole("alert")).toContainText("hidden failure");
  await page.evaluate(() => (window as unknown as { suspense: { show(): void } }).suspense.show());
  await expect(save).toBeVisible();
  await expect(status).toHaveText("error");
});

for (const renderer of ["native", "react"]) {
  test(`${renderer} does not confirm an already separated field from another replacement`, async ({ page }) => {
    const keys: string[] = [];
    await page.route("**/fixture/change", async route => {
      keys.push(route.request().headers()["idempotency-key"]!);
      if (keys.length <= 2) await route.abort("failed");
      else await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?${renderer}&network&sharedStatus=retry&nonRetryable`);
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    const status = page.getByRole("status", { name: "Save status" }).first();
    const save = page.getByRole("button", { name: "Save" }).first();
    const retry = page.getByRole("button", { name: "Retry" }).first();
    const alternate = page.locator('[data-slot="alternateStatus"]').first();

    await retry.click();
    await expect(status).toHaveText("error");
    await expect.poll(() => keys.length).toBe(1);
    await save.click();
    await expect(status).toHaveText("error");
    await expect.poll(() => keys.length).toBe(2);

    await page.locator("input").first().press("Control+F5");
    await expect(alternate).toHaveText("idle");
    await save.click();
    await expect(status).toHaveText("success");
    await expect.poll(() => keys.length).toBe(3);

    await retry.click();
    await expect(alternate).toHaveText("success");
    await expect.poll(() => keys.length).toBe(4);
  });
}

test("React keeps a pending save when a hidden Activity container is moved", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await save.click();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  await page.evaluate(() => (window as unknown as { moveHost(connected: boolean): void }).moveHost(false));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await page.evaluate(() => (window as unknown as { mutateDetachedView(): void }).mutateDetachedView());
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { moveHost(connected: boolean): void }).moveHost(true));
  await page.evaluate(() => (window as unknown as { suspense: { show(): void } }).suspense.show());
  await expect(save).toBeVisible();
  release();
  await expect(status).toHaveText("success");
});

test("React cancels a pending save when a moved view is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { moveHost(connected: boolean): void }).moveHost(false));
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React installs cancellation before the first action and unmounts in the same task", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&lateReject");
  await expect(page.locator("template")).toBeAttached();
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll("button")).find(candidate => candidate.textContent === "Save")!;
    button.click();
    (window as unknown as { unmountView(): void }).unmountView();
  });
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
});

test("React suppresses an error from a row removed before the deferred callback", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => {
    const fixture = window as unknown as { rejectSave(error: Error): void; removeFirstRow(): void };
    fixture.rejectSave(new Error("removed row failure"));
    fixture.removeFirstRow();
  });
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React catches an exception thrown by the host onError callback", async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  await page.goto("/tests/collections.html?react&lateReject&throwingError");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { rejectSave(error: Error): void }).rejectSave(new Error("host failure")));
  await expect(status).toHaveText("error");
  await expect.poll(() => page.evaluate(() => (window as unknown as { onErrorCalls?: number }).onErrorCalls ?? 0)).toBe(1);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors.some(message => message.includes("Unfol: onError handler threw.") && message.includes("Host onError failed"))).toBe(true);
});

test("React cancels a pending save when an ancestor container is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&nested");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels a pending save when a hidden ancestor container is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&nested&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels a pending save when a visible ancestor container is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&nested");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels a pending save when a hidden ancestor container is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&nested&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeHidden();
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React suppresses an error after a hidden Activity view is unmounted", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&activity&lateReject&uncancellable");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  await page.evaluate(() => {
    const fixture = window as unknown as { unmountView(): void; rejectSave(error: Error): void };
    fixture.unmountView();
    fixture.rejectSave(new Error("hidden late failure"));
  });
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React cancels a pending save when a root in another document is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&iframe");
  const view = page.frameLocator("iframe");
  await view.getByRole("textbox", { name: "First" }).fill("approved");
  await view.getByRole("button", { name: "Save" }).first().click();
  await expect(view.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React suppresses an error after a visible ancestor container is removed", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject&nested");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => {
    const fixture = window as unknown as { rejectSave(error: Error): void; removeViewContainer(): void };
    fixture.removeViewContainer();
    fixture.rejectSave(new Error("removed ancestor failure"));
  });
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React cancels a pending save when a visible body portal top is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalBody");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removePortalTop(): void }).removePortalTop());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels a pending save when a visible portal top is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portal");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removePortalTop(): void }).removePortalTop());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels a pending save when a portal is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portal");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React suppresses an error after a portal is unmounted", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject&portal");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => {
    const fixture = window as unknown as { unmountView(): void; rejectSave(error: Error): void };
    fixture.unmountView();
    fixture.rejectSave(new Error("removed portal failure"));
  });
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

for (const layout of ["normal", "portalMany"]) {
  test(`React skips ancestor traversal for unrelated mutations in a ${layout} view`, async ({ page }) => {
    await page.goto(`/tests/collections.html?react&suspense&lateReject&${layout}`);
    await page.getByRole("textbox", { name: "First" }).first().fill("approved");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
    const reads = await page.evaluate(async () => {
      const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "parentNode")!;
      let count = 0;
      Object.defineProperty(Node.prototype, "parentNode", {
        ...descriptor, get() { count++; return descriptor.get!.call(this); },
      });
      try {
        document.body.append(document.createElement("aside"));
        document.querySelector("main > output")!.append(document.createElement("i"));
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        return count;
      } finally {
        Object.defineProperty(Node.prototype, "parentNode", descriptor);
      }
    });
    expect(reads).toBe(0);
  });
}

test("React keeps read-only views free of the action marker", async ({ page }) => {
  await page.goto("/tests/collections.html?react&readonly");
  await expect(page.locator("li")).toHaveCount(1);
  await expect(page.locator("li:last-child")).toHaveCount(1);
  await expect(page.locator("template")).toHaveCount(0);
});

test("React removes the action marker when a revision makes a view static", async ({ page }) => {
  await page.goto("/tests/collections.html?react&switchStatic");
  await expect(page.locator("template")).toHaveCount(1);
  await expect(page.locator("li:last-child")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { setStatic(): void }).setStatic());
  await expect(page.locator("template")).toHaveCount(0);
  await expect(page.locator("li:last-child")).toHaveCount(1);
});

test("React suppresses a pending non-cancellable error after a static revision and unmount", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { makeStaticActions(): void }).makeStaticActions());
  await expect(page.locator("article")).toBeVisible();
  await page.evaluate(() => {
    const fixture = window as unknown as { unmountView(): void; rejectSave(error: Error): void };
    fixture.unmountView();
    fixture.rejectSave(new Error("static late failure"));
  });
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React drops the marker when the last action row is removed with a pending save", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense");
  await page.getByRole("textbox", { name: "Second" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).nth(1).click();
  await expect(page.getByRole("status", { name: "Save status" }).nth(1)).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeAllRows(): void }).removeAllRows());
  await expect(page.locator("template")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React does not sweep portal watchers on an unrelated body removal while hidden", async ({ page }) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "isConnected")!;
    const fixture = window as unknown as { isConnectedReads?: number };
    fixture.isConnectedReads = 0;
    Object.defineProperty(Node.prototype, "isConnected", {
      configurable: true,
      get() {
        fixture.isConnectedReads = (fixture.isConnectedReads ?? 0) + 1;
        return descriptor.get!.call(this);
      },
    });
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalBody&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeHidden();
  const reads = await page.evaluate(async () => {
    const fixture = window as unknown as { isConnectedReads?: number };
    const before = fixture.isConnectedReads ?? 0;
    const aside = document.createElement("aside");
    document.body.append(aside);
    aside.remove();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return (fixture.isConnectedReads ?? 0) - before;
  });
  expect(reads).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  release();
});

test("React cancels every pending save in a shared portal", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalPair");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("textbox", { name: "Second" }).fill("approved");
  const statuses = page.getByRole("status", { name: "Save status" });
  await page.getByRole("button", { name: "Save" }).nth(0).click();
  await page.getByRole("button", { name: "Save" }).nth(1).click();
  await expect(statuses.nth(0)).toHaveText("pending");
  await expect(statuses.nth(1)).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removePortalTop(): void }).removePortalTop());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { abortCount?: number }).abortCount ?? 0)).toBe(2);
  release();
});

test("React observes a replaced portal marker and cancels when its visible root is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalDirect");
  await page.evaluate(() => {
    const marker = document.querySelector("template[data-unfol-marker]")!;
    marker.setAttribute("data-old-marker", "");
    marker.previousElementSibling?.setAttribute("data-view-root", "kept");
  });
  await page.evaluate(() => (window as unknown as { removeAllRows(): void }).removeAllRows());
  await expect(page.locator("template")).toHaveCount(0);
  await expect(page.locator("[data-view-root=kept]")).toHaveCount(1);
  await page.evaluate(() => (window as unknown as { restoreRows(): void }).restoreRows());
  await expect(page.locator("template[data-unfol-marker]")).toHaveCount(1);
  await expect(page.locator("template[data-old-marker]")).toHaveCount(0);
  await expect(page.locator("[data-view-root=kept]")).toHaveCount(1);
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeVisibleRoot(): void }).removeVisibleRoot());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels a replaced hidden portal after rows are repopulated", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalDirect&activity");
  await page.evaluate(() => (document.querySelector("template[data-unfol-marker]") as HTMLTemplateElement).setAttribute("data-old-marker", ""));
  await page.evaluate(() => (window as unknown as { removeAllRows(): void }).removeAllRows());
  await expect(page.locator("template")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { restoreRows(): void }).restoreRows());
  await expect(page.locator("template[data-unfol-marker]")).toHaveCount(1);
  await expect(page.locator("template[data-old-marker]")).toHaveCount(0);
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeHidden();
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels a pending save when the visible view root is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeVisibleRoot(): void }).removeVisibleRoot());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React suppresses a non-cancellable error after the visible view root is removed", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeVisibleRoot(): void }).removeVisibleRoot());
  await page.evaluate(() => (window as unknown as { rejectSave(error: Error): void }).rejectSave(new Error("removed root failure")));
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React keeps a collapsed action out of read-only DOM", async ({ page }) => {
  await page.goto("/tests/collections.html?react&collapsed");
  await expect(page.locator("li")).toHaveCount(1);
  await expect(page.locator("li:last-child")).toHaveCount(1);
  await expect(page.locator("template")).toHaveCount(0);
});

test("React suppresses a queued error after a static revision and unmount", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { makeStaticActions(): void }).makeStaticActions());
  await expect(page.locator("article")).toBeVisible();
  await page.evaluate(() => {
    const fixture = window as unknown as {
      holdErrorTimers(): void; rejectSave(error: Error): void;
    };
    fixture.holdErrorTimers();
    fixture.rejectSave(new Error("queued static failure"));
  });
  await expect(page.locator("template")).toHaveCount(1);
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await page.evaluate(() => (window as unknown as { releaseErrorTimers?: () => void }).releaseErrorTimers?.());
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React keeps a save alive when a valid render swaps the root tag", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalDirect&tagSwap");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.locator("article")).toBeAttached();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React reports a non-cancellable error after a valid root tag swap", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject&tagSwap");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.locator("article")).toBeAttached();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { rejectSave(error: Error): void }).rejectSave(new Error("swap failure")));
  await expect(page.getByRole("alert")).toContainText("swap failure");
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("error");
});

test("React ignores removal of a foreign sibling and of one view footer", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&footer");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { insertSiblingAside(): void }).insertSiblingAside());
  await page.getByRole("textbox", { name: "First" }).fill("approved again");
  await page.evaluate(() => (window as unknown as { removeForeignAside(): void }).removeForeignAside());
  await page.evaluate(() => (window as unknown as { removeFooter(): void }).removeFooter());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React requests the removal marker once for many action rows", async ({ page }) => {
  await page.goto("/tests/collections.html?react&manyRows");
  await expect(page.locator("template[data-unfol-marker]")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(500);
  const calls = await page.evaluate(() =>
    (window as unknown as { markerSetStateCalls?: number }).markerSetStateCalls ?? 0);
  expect(calls).toBeLessThanOrEqual(2);
});

for (const edits of [0, 1, 2, 3]) {
  test(`React cancels when the replaced portal root is removed after ${edits} edits`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/fixture/change", async route => {
      await held;
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto("/tests/collections.html?react&network&suspense&portalDirect&tagSwap");
    const field = page.getByRole("textbox", { name: "First" });
    for (let index = 0; index < edits; index++) await field.fill(`approved ${index}`);
    await field.fill("approved");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.locator("article")).toBeAttached();
    await page.evaluate(() => (window as unknown as { removeVisibleRoot(): void }).removeVisibleRoot());
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
    release();
  });
}

test("React does not traverse every row when one row is edited without pending saves", async ({ page }) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "nodeType")!;
    const fixture = window as unknown as { buttonReads?: number };
    fixture.buttonReads = 0;
    Object.defineProperty(Node.prototype, "nodeType", {
      configurable: true,
      get() {
        if ((this as Element).tagName === "BUTTON") fixture.buttonReads = (fixture.buttonReads ?? 0) + 1;
        return descriptor.get!.call(this);
      },
    });
  });
  await page.goto("/tests/collections.html?react&manyRows");
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(500);
  await page.evaluate(() => { (window as unknown as { buttonReads?: number }).buttonReads = 0; });
  await page.getByRole("textbox", { name: "Row 250" }).fill("edited");
  const after = await page.evaluate(() => (window as unknown as { buttonReads?: number }).buttonReads ?? 0);
  expect(after).toBe(0);
});

test("React cancels when a moved portal ancestor is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.evaluate(() => (window as unknown as { wrapPortalDest(): void }).wrapPortalDest());
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.evaluate(() => (window as unknown as { movePortalWrapper(): void }).movePortalWrapper());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { removePortalWrapper(): void }).removePortalWrapper());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels when the shadow host of a nested portal destination is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.evaluate(() => (window as unknown as { attachShadowDest(): void }).attachShadowDest());
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { removeShadowHost(): void }).removeShadowHost());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React checks removal once for destinations sharing one portal ancestor", async ({ page }) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "isConnected")!;
    const fixture = window as unknown as { markerReads?: number };
    fixture.markerReads = 0;
    Object.defineProperty(Node.prototype, "isConnected", {
      configurable: true,
      get() {
        if (this instanceof HTMLTemplateElement && this.hasAttribute("data-unfol-marker")) {
          fixture.markerReads = (fixture.markerReads ?? 0) + 1;
        }
        return descriptor.get!.call(this);
      },
    });
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalMany");
  await page.getByRole("textbox", { name: "First" }).first().fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  const reads = await page.evaluate(async () => {
    const fixture = window as unknown as { markerReads?: number; removeSharedPortalParent(): void };
    fixture.markerReads = 0;
    fixture.removeSharedPortalParent();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return fixture.markerReads ?? 0;
  });
  expect(reads).toBeLessThanOrEqual(3);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { restoreSharedPortalParent(): void }).restoreSharedPortalParent());
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React keeps a save alive when the marker container is removed but the portal form stays", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter&nested");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await page.waitForTimeout(100);
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React cancels when the same-origin iframe hosting a portal destination is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.evaluate(() => (window as unknown as { movePortalDestToIframe(): void }).movePortalDestToIframe());
  const framedForm = page.frameLocator("#portal-iframe");
  await framedForm.getByRole("textbox", { name: "First" }).fill("approved");
  await framedForm.getByRole("button", { name: "Save" }).first().click();
  await expect(framedForm.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { removePortalIframe(): void }).removePortalIframe());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels when a replaced portal root is removed after the marker container", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter&nested&portalSwap");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("article"));
  await expect.poll(() => page.getByTestId("portal-swap-root").evaluate(element => element.tagName)).toBe("ARTICLE");
  await page.evaluate(() => document.querySelector("[data-testid=portal-swap-root]")?.remove());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React keeps a save alive through a temporary null portal root after the marker container", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter&nested&portalSwap");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("null"));
  await expect(page.getByTestId("portal-swap-root")).toBeHidden();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("section"));
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React cancels when the same-origin iframe hosting a portal destination navigates", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.evaluate(() => (window as unknown as { movePortalDestToIframe(): void }).movePortalDestToIframe());
  const framedForm = page.frameLocator("#portal-iframe");
  await framedForm.getByRole("textbox", { name: "First" }).fill("approved");
  await framedForm.getByRole("button", { name: "Save" }).first().click();
  await expect(framedForm.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { navigatePortalIframe(): void }).navigatePortalIframe());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels when the iframe hosting the view root is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&iframe");
  const view = page.frameLocator("iframe");
  await view.getByRole("textbox", { name: "First" }).fill("approved");
  await view.getByRole("button", { name: "Save" }).first().click();
  await expect(view.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => document.querySelector("iframe")?.remove());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels when a root restored into document.body is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter&nested&portalSwapBody");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("null"));
  await expect(page.getByTestId("portal-swap-root")).toBeHidden();
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("section"));
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  await page.evaluate(() => document.querySelector("[data-testid=portal-swap-root]")?.remove());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React keeps a save alive on foreign insertions during a temporary null root", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter&nested&portalSwap");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("null"));
  await expect(page.getByTestId("portal-swap-root")).toBeHidden();
  await page.evaluate(() => document.querySelector("section")?.appendChild(document.createElement("i")));
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("section"));
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React reports an error rejected during a temporary null root after restoring it", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&lateReject&portalSwap&nested");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("null"));
  await expect(page.getByTestId("portal-swap-root")).toBeHidden();
  await page.evaluate(() => (window as unknown as { rejectSave(error: Error): void }).rejectSave(new Error("null-state failure")));
  await page.waitForTimeout(100);
  await expect(page.getByRole("alert")).toContainText("null-state failure");
  expect(await page.evaluate(() => (window as unknown as { onErrorCalls?: number }).onErrorCalls ?? 0)).toBe(1);
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("section"));
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("error");
});

for (const suffix of ["", "&activity"] as const) {
  test(`React keeps a save alive through a temporary null root after showing the view again${suffix}`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/fixture/change", async route => {
      await held;
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?react&network&suspense&portalOuter&nested&portalSwap${suffix}`);
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
    await page.evaluate(() => (window as unknown as { suspense: { hide(): void; show(): void } }).suspense.hide());
    await page.waitForTimeout(100);
    await page.evaluate(() => (window as unknown as { suspense: { hide(): void; show(): void } }).suspense.show());
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
    await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
    await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("null"));
    await expect(page.getByTestId("portal-swap-root")).toBeHidden();
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
    await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("section"));
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
    release();
    await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
  });
}

test("React cancels when a portal iframe navigates while a subresource is still loading", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  let releaseImage!: () => void;
  const heldImage = new Promise<void>(resolve => { releaseImage = resolve; });
  await page.route("**/held-image", async route => {
    await heldImage;
    await route.fulfill({ status: 200, body: "x" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.evaluate(() => (window as unknown as { movePortalDestToIframe(): void }).movePortalDestToIframe());
  const framedForm = page.frameLocator("#portal-iframe");
  await framedForm.getByRole("textbox", { name: "First" }).fill("approved");
  await framedForm.getByRole("button", { name: "Save" }).first().click();
  await expect(framedForm.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.evaluate(() => (window as unknown as { navigatePortalIframeHeld(): void }).navigatePortalIframeHeld());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  releaseImage();
  release();
});

test("React cancels when a portal iframe navigates to an opaque-origin document", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.evaluate(() => (window as unknown as { movePortalDestToIframe(): void }).movePortalDestToIframe());
  const framedForm = page.frameLocator("#portal-iframe");
  await framedForm.getByRole("textbox", { name: "First" }).fill("approved");
  await framedForm.getByRole("button", { name: "Save" }).first().click();
  await expect(framedForm.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.evaluate(() => (window as unknown as { navigatePortalIframeSandbox(): void }).navigatePortalIframeSandbox());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React does not re-walk portal roots for a foreign insertion into one destination", async ({ page }) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "nodeType")!;
    const fixture = window as unknown as { buttonReads?: number };
    fixture.buttonReads = 0;
    Object.defineProperty(Node.prototype, "nodeType", {
      configurable: true,
      get() {
        if (this instanceof HTMLButtonElement) fixture.buttonReads = (fixture.buttonReads ?? 0) + 1;
        return descriptor.get!.call(this);
      },
    });
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalMany");
  await page.getByRole("textbox", { name: "First" }).first().fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  const reads = await page.evaluate(async () => {
    const fixture = window as unknown as { buttonReads?: number };
    fixture.buttonReads = 0;
    document.querySelector("#shared-portal-parent > div")?.appendChild(document.createElement("i"));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return fixture.buttonReads ?? 0;
  });
  expect(reads).toBeLessThanOrEqual(10);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React keeps a save started outside an iframe when that iframe navigates or is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalMany");
  await page.evaluate(() => (window as unknown as { adoptLastSharedDestToIframe(): void }).adoptLastSharedDestToIframe());
  await page.getByRole("textbox", { name: "First" }).first().fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { navigatePortalIframe(): void }).navigatePortalIframe());
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  await page.evaluate(() => (window as unknown as { removePortalIframe(): void }).removePortalIframe());
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React cancels when a root restored into the marker boundary destination is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter&nested&portalSwapBody&portalDirect");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => document.querySelector("[data-testid=outer-shell]")?.closest("section")?.remove());
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("null"));
  await expect(page.getByTestId("portal-swap-root")).toBeHidden();
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("section"));
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  await page.evaluate(() => document.querySelector("[data-testid=portal-swap-root]")?.remove());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

for (const exit of ["removed", "navigated"] as const) {
  test(`React suppresses a non-cancellable error after its hosting iframe is ${exit}`, async ({ page }) => {
    await page.goto("/tests/collections.html?react&suspense&lateReject&uncancellable&iframe");
    const view = page.frameLocator("iframe");
    await view.getByRole("textbox", { name: "First" }).fill("approved");
    await view.getByRole("button", { name: "Save" }).first().click();
    await expect(view.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
    await page.evaluate(exitMode => {
      const frame = document.querySelector("iframe") as HTMLIFrameElement | null;
      if (!frame) return;
      if (exitMode === "navigated") frame.srcdoc = "<p>navigated</p>";
      else frame.remove();
    }, exit);
    if (exit === "navigated") await expect(page.frameLocator("iframe").locator("p")).toHaveText("navigated");
    await rejectAndWaitForErrorDispatch(page, "late out-of-frame error");
    expect(await page.evaluate(() => (window as unknown as { onErrorCalls?: number }).onErrorCalls ?? 0)).toBe(0);
    await expect(page.getByRole("alert")).toBeEmpty();
  });
}

test("React does not re-walk shared body destinations for a batch of foreign insertions", async ({ page }) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "nodeType")!;
    const fixture = window as unknown as { buttonReads?: number; subscriptionVisits?: number };
    fixture.buttonReads = 0;
    fixture.subscriptionVisits = 0;
    Object.defineProperty(Node.prototype, "nodeType", {
      configurable: true,
      get() {
        if (this instanceof HTMLButtonElement) fixture.buttonReads = (fixture.buttonReads ?? 0) + 1;
        return descriptor.get!.call(this);
      },
    });
    // Count entries yielded by sizeable Map registries (the shared
    // destination subscription index has one entry per watched top).
    const values = Map.prototype.values;
    Map.prototype.values = function (this: Map<unknown, unknown>) {
      const size = this.size;
      const iterator = values.call(this);
      return {
        next() {
          const result = iterator.next();
          if (!result.done && size >= 10) fixture.subscriptionVisits = (fixture.subscriptionVisits ?? 0) + 1;
          return result;
        },
        [Symbol.iterator]() { return this; },
      };
    } as typeof Map.prototype.values;
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalManyBody");
  await page.getByRole("textbox", { name: "First" }).first().fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  const reads = await page.evaluate(async () => {
    const fixture = window as unknown as { buttonReads?: number; subscriptionVisits?: number };
    fixture.buttonReads = 0;
    fixture.subscriptionVisits = 0;
    for (let index = 0; index < 100; index++) document.body.appendChild(document.createElement("i"));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return { buttons: fixture.buttonReads ?? 0, visits: fixture.subscriptionVisits ?? 0 };
  });
  expect(reads.buttons).toBeLessThanOrEqual(10);
  expect(reads.visits).toBeLessThanOrEqual(200);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React cancels when the document hosting the React root navigates while a subresource is loading", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  let releaseImage!: () => void;
  const heldImage = new Promise<void>(resolve => { releaseImage = resolve; });
  await page.route("**/held-image", async route => {
    await heldImage;
    await route.fulfill({ status: 200, body: "x" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&iframe&portalSwapBody");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { navigateDirectIframeHeld(): void }).navigateDirectIframeHeld());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  releaseImage();
  release();
});

test("React keeps a save when a secondary iframe exits after the exterior root was replaced", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter&portalSwapTwo");
  await page.evaluate(() => (window as unknown as { adoptSecondDestToIframe(): void }).adoptSecondDestToIframe());
  await page.getByRole("textbox", { name: "First" }).first().fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.evaluate(() => (window as unknown as { setPortalSwapMode(mode: string): void }).setPortalSwapMode("article"));
  await expect.poll(() => page.getByTestId("portal-swap-root").first().evaluate(element => element.tagName)).toBe("ARTICLE");
  await page.evaluate(() => (window as unknown as { navigatePortalIframe(): void }).navigatePortalIframe());
  await expect(page.frameLocator("#portal-iframe").locator("p")).toHaveText("navigated");
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await expect(page.getByTestId("portal-swap-root").first()).toBeVisible();
  await page.evaluate(() => document.querySelector("[data-testid=portal-swap-root]")?.remove());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

for (const exit of ["removed", "navigated"] as const) {
  test(`React suppresses a non-cancellable error after its moved portal iframe is ${exit}`, async ({ page }) => {
    await page.goto("/tests/collections.html?react&suspense&lateReject&uncancellable&portalOuter");
    await page.evaluate(() => (window as unknown as { movePortalDestToIframe(): void }).movePortalDestToIframe());
    const framedForm = page.frameLocator("#portal-iframe");
    await framedForm.getByRole("textbox", { name: "First" }).fill("approved");
    await framedForm.getByRole("button", { name: "Save" }).first().click();
    await expect(framedForm.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
    await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
    await page.evaluate(exitMode => {
      const frame = document.getElementById("portal-iframe") as HTMLIFrameElement | null;
      if (!frame) return;
      if (exitMode === "navigated") frame.srcdoc = "<p>navigated</p>";
      else frame.remove();
    }, exit);
    if (exit === "navigated") await expect(page.frameLocator("#portal-iframe").locator("p")).toHaveText("navigated");
    await rejectAndWaitForErrorDispatch(page, "moved-portal late error");
    expect(await page.evaluate(() => (window as unknown as { onErrorCalls?: number }).onErrorCalls ?? 0)).toBe(0);
    await expect(page.getByRole("alert")).toBeEmpty();
  });
}

for (const suffix of ["", "&portalDirect"] as const) {
  test(`React cancels when the iframe that received createRoot navigates with the whole view in an exterior portal${suffix}`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/fixture/change", async route => {
      await held;
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?react&network&suspense&iframe&portal${suffix}`);
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
    await page.evaluate(() => (window as unknown as { navigateDirectIframe(): void }).navigateDirectIframe());
    await expect(page.frameLocator("iframe").locator("p")).toHaveText("navigated");
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
    release();
  });
}

for (const exit of ["removed", "navigated"] as const) {
  test(`React suppresses a non-cancellable error after a portal moved into an iframe during the action ${exit}`, async ({ page }) => {
    await page.goto("/tests/collections.html?react&suspense&lateReject&uncancellable&portalOuter");
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
    await page.evaluate(() => (window as unknown as { movePortalDestToIframe(): void }).movePortalDestToIframe());
    await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
    await page.evaluate(exitMode => {
      const frame = document.getElementById("portal-iframe") as HTMLIFrameElement | null;
      if (!frame) return;
      if (exitMode === "navigated") frame.srcdoc = "<p>navigated</p>";
      else frame.remove();
    }, exit);
    if (exit === "navigated") await expect(page.frameLocator("#portal-iframe").locator("p")).toHaveText("navigated");
    await rejectAndWaitForErrorDispatch(page, "moved-during-action late error");
    expect(await page.evaluate(() => (window as unknown as { onErrorCalls?: number }).onErrorCalls ?? 0)).toBe(0);
    await expect(page.getByRole("alert")).toBeEmpty();
  });
}

test("React cancels when the root container moves into an iframe during a save and that iframe navigates", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portal");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { moveRootContainerToIframe(): void }).moveRootContainerToIframe());
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { navigatePortalIframe(): void }).navigatePortalIframe());
  await expect(page.frameLocator("#portal-iframe").locator("p")).toHaveText("navigated");
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels when a normal root container moves into an iframe during a save and that iframe navigates", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { moveRootContainerToIframe(): void }).moveRootContainerToIframe());
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { navigatePortalIframe(): void }).navigatePortalIframe());
  await expect(page.frameLocator("#portal-iframe").locator("p")).toHaveText("navigated");
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels when the auxiliary window hosting the root is closed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portal");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { moveRootContainerToAux(): void }).moveRootContainerToAux());
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { closeAuxWindow(): void }).closeAuxWindow());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { __auxWindow?: Window | null }).__auxWindow?.closed ?? false)).toBe(true);
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React still observes the form after its root moves to another parent", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&lateReject&nested");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => document.body.append(document.querySelector("main > section")!));
  await expect(status).toHaveText("pending");
  expect(await page.evaluate(() => !!(window as unknown as { suspenseAborted?: boolean }).suspenseAborted)).toBe(false);
  await page.evaluate(() => (window as unknown as { removeViewContainer(): void }).removeViewContainer());
  await expect.poll(() => page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted)).toBe(true);
});

test("React follows a root ancestor adopted into an iframe during a save", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&lateReject&portal");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => {
    const frame = document.body.appendChild(document.createElement("iframe"));
    frame.contentDocument!.body.append(document.querySelector("main")!);
  });
  await expect(page.frameLocator("iframe").locator("main > section")).toBeAttached();
  expect(await page.evaluate(() => !!(window as unknown as { suspenseAborted?: boolean }).suspenseAborted)).toBe(false);
  await page.evaluate(() => { document.querySelector("iframe")!.srcdoc = "<p>replacement</p>"; });
  await expect(page.frameLocator("iframe").locator("p")).toHaveText("replacement");
  await expect.poll(() => page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted)).toBe(true);
});

test("React cancels when an auxiliary Document used as the root closes", async ({ page }) => {
  const popup = page.waitForEvent("popup");
  await page.goto("/tests/collections.html?react&suspense&lateReject&portal&auxDocument");
  const aux = await popup;
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await Promise.all([
    aux.waitForEvent("close"),
    page.evaluate(() => (window as unknown as { closeAuxWindow(): void }).closeAuxWindow()),
  ]);
  await expect.poll(() => page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted)).toBe(true);
});

test("React reports an error when the root lives in an inert template fragment", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&portal&uncancellable&lateReject&templateRoot");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await rejectAndWaitForErrorDispatch(page, "fragment failure");
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("error");
  await expect(page.getByRole("alert")).toContainText("fragment failure");
  expect(await page.evaluate(() => (window as unknown as { onErrorCalls?: number }).onErrorCalls ?? 0)).toBe(1);
});

for (const mode of ["textSwap", "nullSwap"] as const) {
  test(`React keeps a save alive when the root renders ${mode === "textSwap" ? "text" : "null"} while pending`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/fixture/change", async route => {
      await held;
      await route.fulfill({ status: 200, body: "{}" });
    });
    await page.goto(`/tests/collections.html?react&network&suspense&${mode}`);
    await page.getByRole("textbox", { name: "First" }).fill("approved");
    await page.getByRole("button", { name: "Save" }).first().click();
    // The root must actually swap away from the form while the response is held.
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeHidden();
    await expect(page.getByRole("textbox", { name: "First" })).toBeHidden();
    if (mode === "textSwap") await expect(page.getByText("Guardando…")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
    release();
    await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  });
}

test("React cancels when an ancestor of a nested portal destination is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.evaluate(() => (window as unknown as { wrapPortalDest(): void }).wrapPortalDest());
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { removePortalWrapper(): void }).removePortalWrapper());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React cancels when a moved nested portal destination is removed from its new parent", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.evaluate(() => (window as unknown as { movePortalDest(): void }).movePortalDest());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { removePortalDest(): void }).removePortalDest());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React does not traverse every row when one row is edited during a pending save", async ({ page }) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "nodeType")!;
    const fixture = window as unknown as { elementReads?: number };
    fixture.elementReads = 0;
    Object.defineProperty(Node.prototype, "nodeType", {
      configurable: true,
      get() {
        if (this instanceof Element) fixture.elementReads = (fixture.elementReads ?? 0) + 1;
        return descriptor.get!.call(this);
      },
    });
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&manyRows");
  await page.getByRole("textbox", { name: "Row 1", exact: true }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  const after = await page.evaluate(async () => {
    const input = document.querySelectorAll("input")[249]!;
    input.focus({ preventScroll: true });
    const fixture = window as unknown as { elementReads: number };
    fixture.elementReads = 0;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "edited");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return fixture.elementReads;
  });
  expect(after).toBeLessThanOrEqual(10);
  release();
});

test("React reuses the same observer registrations for concurrent saves in a normal root", async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.MutationObserver;
    const fixture = window as unknown as { observerCount?: number; observeCount?: number };
    fixture.observerCount = 0;
    fixture.observeCount = 0;
    window.MutationObserver = class extends Native {
      constructor(callback: MutationCallback) {
        super(callback);
        fixture.observerCount = (fixture.observerCount ?? 0) + 1;
      }
      observe(target: Node, options?: MutationObserverInit) {
        fixture.observeCount = (fixture.observeCount ?? 0) + 1;
        return super.observe(target, options);
      }
    } as unknown as typeof MutationObserver;
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&manyRows");
  await page.evaluate(() => {
    const fixture = window as unknown as { observerCount?: number; observeCount?: number };
    fixture.observerCount = 0;
    fixture.observeCount = 0;
  });
  const counts = () => page.evaluate(() => {
    const { observerCount, observeCount } = window as unknown as { observerCount: number; observeCount: number };
    return { observerCount, observeCount };
  });
  const saveRow = async (index: number) => {
    await page.getByRole("textbox", { name: `Row ${index + 1}`, exact: true }).fill("approved");
    await page.getByRole("button", { name: "Save" }).nth(index).click();
  };
  await saveRow(0);
  const first = await counts();
  // The fixture watches one subtree plus at most one shallow registration
  // per distinct parent from the root through the document.
  expect(first.observerCount).toBeGreaterThan(0);
  expect(first.observeCount).toBeLessThanOrEqual(6);
  for (let index = 1; index < 10; index++) await saveRow(index);
  expect(await counts()).toEqual(first);
  release();
});

test("React checks a fragment root once after repeated saves", async ({ page }) => {
  await page.addInitScript(() => {
    const fixture = window as unknown as { sectionReads?: number; observerCount?: number; observeCount?: number };
    fixture.sectionReads = 0;
    fixture.observerCount = 0;
    fixture.observeCount = 0;
    const connected = Object.getOwnPropertyDescriptor(Node.prototype, "isConnected")!;
    Object.defineProperty(Node.prototype, "isConnected", {
      configurable: true,
      get() {
        if (this instanceof Element && this.tagName === "SECTION" && this.hasAttribute("data-testid")) {
          fixture.sectionReads = (fixture.sectionReads ?? 0) + 1;
        }
        return connected.get!.call(this);
      },
    });
    const Native = window.MutationObserver;
    window.MutationObserver = class extends Native {
      constructor(callback: MutationCallback) {
        super(callback);
        fixture.observerCount = (fixture.observerCount ?? 0) + 1;
      }
      observe(target: Node, options?: MutationObserverInit) {
        fixture.observeCount = (fixture.observeCount ?? 0) + 1;
        return super.observe(target, options);
      }
    } as unknown as typeof MutationObserver;
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalDirect&footer");
  await page.evaluate(() => {
    const fixture = window as unknown as { sectionReads?: number; observerCount?: number; observeCount?: number };
    fixture.sectionReads = 0;
    fixture.observerCount = 0;
    fixture.observeCount = 0;
  });
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.getByRole("button", { name: "Save" }).first();
  for (let index = 0; index < 10; index++) await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  const during = await page.evaluate(() =>
    window as unknown as { observerCount?: number; observeCount?: number });
  expect(during.observerCount ?? 0).toBeLessThanOrEqual(2);
  expect(during.observeCount ?? 0).toBeLessThanOrEqual(4);
  const reads = await page.evaluate(async () => {
    const fixture = window as unknown as { sectionReads?: number };
    fixture.sectionReads = 0;
    document.querySelector("[data-testid=view-footer]")?.remove();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return fixture.sectionReads ?? 0;
  });
  expect(reads).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React keeps a save alive when only the first fragment root is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&footer");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewMain(): void }).removeViewMain());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  release();
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseSaved?: boolean }).suspenseSaved ?? false)).toBe(true);
});

test("React reports a non-cancellable error when only the first fragment root is removed", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject&footer");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeViewMain(): void }).removeViewMain());
  await page.evaluate(() => (window as unknown as { rejectSave(error: Error): void }).rejectSave(new Error("fragment failure")));
  await expect(page.getByRole("alert")).toContainText("fragment failure");
});

test("React cancels when the shell and then the nested portal destination are removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { removePortalDest(): void }).removePortalDest());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React keeps a save alive when a shell around a nested portal is removed", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalOuter");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { removeOuterShell(): void }).removeOuterShell());
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeVisible();
  release();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
});

test("React keeps a pending save when a portal destination is moved", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalInRoot");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const status = page.getByRole("status", { name: "Save status" }).first();
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { movePortalTarget(where: string): void }).movePortalTarget("detached"));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { movePortalTarget(where: string): void }).movePortalTarget("body"));
  release();
  await expect(status).toHaveText("success");
});

test("React cancels a pending save when a moved hidden portal is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalInRoot&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { movePortalTarget(where: string): void }).movePortalTarget("aside"));
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React shares body observation without aborting on an unrelated mutation", async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.MutationObserver;
    (window as unknown as { mutationCallbacks?: number }).mutationCallbacks = 0;
    window.MutationObserver = class extends Native {
      constructor(callback: MutationCallback) {
        super((records, observer) => {
          const fixture = window as unknown as { mutationCallbacks?: number };
          fixture.mutationCallbacks = (fixture.mutationCallbacks ?? 0) + 1;
          callback(records, observer);
        });
      }
    } as unknown as typeof MutationObserver;
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portalBody");
  const status = page.getByRole("status", { name: "Save status" }).first();
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(status).toHaveText("pending");
  const before = await page.evaluate(() => (window as unknown as { mutationCallbacks?: number }).mutationCallbacks ?? 0);
  await page.evaluate(() => document.body.append(document.createElement("aside")));
  await page.waitForTimeout(50);
  const after = await page.evaluate(() => (window as unknown as { mutationCallbacks?: number }).mutationCallbacks ?? 0);
  // Body portals share one destination observer; an unrelated insertion does
  // not fan out to every pending view.
  expect(after - before).toBeLessThanOrEqual(1);
  await expect(status).toHaveText("pending");
  release();
});

test("React saves with a named host element in the document", async ({ page }) => {
  await page.addInitScript(() => {
    const proto = MutationObserver.prototype as unknown as { observe: (...args: unknown[]) => void };
    const observe = proto.observe;
    (window as unknown as { observeCalls?: number }).observeCalls = 0;
    proto.observe = function (this: MutationObserver, ...args: unknown[]) {
      const fixture = window as unknown as { observeCalls?: number };
      fixture.observeCalls = (fixture.observeCalls ?? 0) + 1;
      return observe.apply(this, args);
    };
  });
  await page.route("**/fixture/change", route => route.fulfill({ status: 200, body: "{}" }));
  await page.goto("/tests/collections.html?react&network&namedHost&suspense");
  expect(await page.evaluate(() => !!(document as unknown as { host?: unknown }).host)).toBe(true);
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("success");
  expect(await page.evaluate(() => (window as unknown as { observeCalls?: number }).observeCalls ?? 0)).toBeGreaterThan(0);
});

test("React cancels a pending save when a hidden portal is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&portal&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React suppresses an error after a hidden portal is unmounted", async ({ page }) => {
  await page.goto("/tests/collections.html?react&suspense&activity&lateReject&portal&uncancellable");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  await page.evaluate(() => {
    const fixture = window as unknown as { unmountView(): void; rejectSave(error: Error): void };
    fixture.unmountView();
    fixture.rejectSave(new Error("hidden portal failure"));
  });
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React cancels a pending save when a hidden ShadowRoot is unmounted", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&shadowRoot&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  await save.click();
  await expect(page.getByRole("status", { name: "Save status" }).first()).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeAttached();
  await expect(save).toBeHidden();
  await page.evaluate(() => (window as unknown as { unmountView(): void }).unmountView());
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(true);
  release();
});

test("React keeps a pending save when a hidden ShadowRoot host is moved", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fixture/change", async route => {
    await held;
    await route.fulfill({ status: 200, body: "{}" });
  });
  await page.goto("/tests/collections.html?react&network&suspense&shadowRoot&activity");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  const save = page.locator("button", { hasText: "Save" }).first();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await save.click();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => (window as unknown as { moveHost(connected: boolean): void }).moveHost(false));
  await page.evaluate(() => (window as unknown as { suspense: { hide(): void } }).suspense.hide());
  await expect(save).toBeHidden();
  expect(await page.evaluate(() => (window as unknown as { suspenseAborted?: boolean }).suspenseAborted ?? false)).toBe(false);
  await page.evaluate(() => (window as unknown as { moveHost(connected: boolean): void }).moveHost(true));
  await page.evaluate(() => (window as unknown as { suspense: { show(): void } }).suspense.show());
  await expect(save).toBeVisible();
  release();
  await expect(status).toHaveText("success");
});

test("React suppresses the first non-cancellable action after an immediate unmount", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.evaluate(() => {
    const fixture = window as unknown as { unmountView(): void; rejectSave(error: Error): void };
    const button = Array.from(document.querySelectorAll("button")).find(candidate => candidate.textContent === "Save")!;
    button.click();
    fixture.unmountView();
    fixture.rejectSave(new Error("visible late failure"));
  });
  await page.waitForTimeout(50);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("React keeps a deferred row error across a state-schema revision", async ({ page }) => {
  await page.goto("/tests/collections.html?react&lateReject");
  await page.getByRole("textbox", { name: "First" }).fill("approved");
  await page.getByRole("button", { name: "Save" }).first().click();
  const status = page.getByRole("status", { name: "Save status" }).first();
  await expect(status).toHaveText("pending");
  await page.evaluate(() => {
    const fixture = window as unknown as { holdErrorTimers(): void; rejectSave(error: Error): void };
    fixture.holdErrorTimers();
    fixture.rejectSave(new Error("revision failure"));
  });
  await expect(page.getByRole("alert")).toBeEmpty();
  await page.evaluate(() => (window as unknown as { addStateField(): void }).addStateField());
  // The revision must actually replace the row state schema while keeping the row mounted.
  await expect(page.getByRole("heading", { name: "Filter" })).toHaveCount(3);
  await expect(page.locator("button", { hasText: "Save" })).toHaveCount(2);
  await expect(page.getByRole("alert")).toBeEmpty();
  await page.evaluate(() => (window as unknown as { releaseErrorTimers?: () => void }).releaseErrorTimers?.());
  await expect(page.getByRole("alert")).toContainText("revision failure");
  await expect(status).toHaveText("error");
});
