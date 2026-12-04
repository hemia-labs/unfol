import { expect, test } from "@playwright/test";

for (const version of ["1.0", "1.1"]) {
  for (const renderer of ["native", "react"]) {
    test(`${renderer} preserves class methods and optional action arguments in schema ${version}`, async ({ page }) => {
      await page.goto(`/tests/legacy.html?${renderer}&version=${version}`);
      const receipt = page.locator("output");
      await page.getByRole("button", { name: "First" }).click();
      await expect(receipt).toHaveText("First / undefined");
      await page.getByRole("button", { name: "Refresh" }).click();
      await page.getByRole("button", { name: "Update 1" }).click();
      await expect(receipt).toHaveText("Update 1 / selected");
      await page.getByRole("button", { name: "Refresh" }).click();
      await page.getByRole("button", { name: "Update 2" }).click();
      await expect(receipt).toHaveText("Update 2 / undefined");
    });
  }
}

for (const version of ["1.0", "1.1"]) {
  test(`DOM isolates same-origin iframe records after a rejected schema ${version} patch`, async ({ page }) => {
    await page.goto(`/tests/host-values.html?native&version=${version}`);
    await page.getByRole("button", { name: "Reject patch" }).click();
    await expect(page.getByRole("alert")).toContainText("data.label");
    await page.getByRole("button", { name: "Save A" }).click();
    await expect(page.locator("output")).toHaveText("A");
  });
}

for (const renderer of ["native", "react"]) {
  test(`${renderer} revises cyclic host state and rejects shared memory without changing Save`, async ({ page }) => {
    await page.route("**/tests/host-values.html*", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp" } });
    });
    await page.goto(`/tests/host-values.html?${renderer}`);
    await page.getByRole("button", { name: "Revise" }).click();
    await page.getByRole("button", { name: "Save A" }).click();
    await expect(page.getByRole("alert")).toBeEmpty();
    await expect(page.locator("output")).toHaveText("A / true / true");
    await page.getByRole("button", { name: "Reject patch" }).click();
    await expect(page.getByRole("alert")).toContainText("shared memory");
    await page.locator("output").evaluate(node => { node.textContent = ""; });
    await page.getByRole("button", { name: "Save A" }).click();
    await expect(page.locator("output")).toHaveText("A / true / true");
  });
}

for (const renderer of ["native", "react"]) {
  for (const location of ["state record", "Error.cause"]) {
    test(`${renderer} reconnects a new reference to the edited draft through ${location}`, async ({ page }) => {
      await page.goto(`/tests/host-values.html?${renderer}&edit${location === "Error.cause" ? "&cause" : ""}`);
      const input = page.getByRole("textbox");
      const save = page.getByRole("button", { name: "Save A" });
      await input.fill("edited");
      await save.click();
      await expect(page.locator("output")).toHaveText("edited / edited / true / absent / false");
      await page.getByRole("button", { name: "Revise" }).click();
      await save.click();
      await expect(page.locator("output")).toHaveText("edited / edited / true / edited / true");
      await input.fill("final");
      await save.click();
      await expect(page.locator("output")).toHaveText("final / final / true / final / true");
      await expect(page.getByRole("alert")).toBeEmpty();
    });
  }
}

for (const renderer of ["native", "react"]) {
  test(`${renderer} keeps the selected order when a revision follows a reorder`, async ({ page }) => {
    await page.goto(`/tests/host-values.html?${renderer}&reorder`);
    const save = page.getByRole("button", { name: "Save A" });
    await page.getByRole("button", { name: "Reverse orders" }).click();
    await save.click();
    await expect(page.locator("output")).toHaveText("B,A / absent / false");
    await page.getByRole("button", { name: "Revise" }).click();
    await save.click();
    await expect(page.locator("output")).toHaveText("B,A / A / true");
    await expect(page.getByRole("alert")).toBeEmpty();
  });
}

for (const renderer of ["native", "react"]) {
  test(`${renderer} preserves B's note when a revision removes A's default note`, async ({ page }) => {
    await page.goto(`/tests/host-values.html?${renderer}&select`);
    const save = page.getByRole("button", { name: "Save A" });
    await page.getByRole("button", { name: "Choose B" }).click();
    await save.click();
    await expect(page.locator("output")).toHaveText("B / B local draft / absent / no note");
    await page.getByRole("button", { name: "Revise" }).click();
    await save.click();
    await expect(page.locator("output")).toHaveText("B / B local draft / A / no note");
    await expect(page.getByRole("alert")).toBeEmpty();
  });
}

for (const version of ["1.0", "1.1"]) {
  for (const collection of ["map", "set"]) {
    test(`schema ${version} keeps the binary buffer reached through an iframe ${collection}`, async ({ page }) => {
      await page.goto(`/tests/host-values.html?native&version=${version}&binary=${collection}`);
      await page.getByRole("button", { name: "Save A" }).click();
      await expect(page.locator("output")).toHaveText("SENSOR / 9 / true");
    });
  }
}

for (const renderer of ["native", "react"]) {
  for (const fieldOrder of ["forward", "reverse"]) {
    test(`${renderer} saves the retained draft through both revisions with ${fieldOrder} field order`, async ({ page }) => {
      await page.goto(`/tests/host-values.html?${renderer}&fieldOrder=${fieldOrder}`);
      const input = page.getByRole("textbox");
      const output = page.locator("output");
      const revise = page.getByRole("button", { name: "Revise" });
      await input.fill("edited");
      await revise.click();
      await page.getByRole("button", { name: "Save after first revision" }).click();
      await expect(output).toHaveText("edited / absent");
      await revise.click();
      await expect(input).toHaveValue("edited");
      await page.getByRole("button", { name: "Save A" }).click();
      await expect(output).toHaveText("edited / edited / true / true");
      await expect(page.getByRole("alert")).toBeEmpty();
    });
  }

  for (const fieldOrder of ["forward", "reverse"]) {
    test(`${renderer} keeps an edited field newly declared by another route with ${fieldOrder} field order`, async ({ page }) => {
      await page.goto(`/tests/host-values.html?${renderer}&sharedChanges=${fieldOrder}&declareSharedField`);
      const revise = page.getByRole("button", { name: "Revise" });
      const input = page.getByRole("textbox");
      const output = page.locator("output");
      await revise.click();
      await expect(input).toHaveValue("initial");
      await input.fill("express");
      await page.getByRole("button", { name: "Save after first revision" }).click();
      await expect(output).toHaveText("express / absent");

      await revise.click();
      await page.getByRole("button", { name: "Save A" }).click();
      await expect(output).toHaveText("express / absent");
      await expect(input).toHaveValue("express");
      await expect(page.getByRole("alert")).toBeEmpty();
    });

    test(`${renderer} rejects removing a field retained by a shared draft route with ${fieldOrder} field order`, async ({ page }) => {
      await page.goto(`/tests/host-values.html?${renderer}&sharedChanges=${fieldOrder}&removeSharedField`);
      const input = page.getByRole("textbox");
      const save = page.getByRole("button", { name: "Save A" });
      const output = page.locator("output");
      await input.fill("express");
      await save.click();
      await expect(output).toHaveText("express / absent");

      await page.getByRole("button", { name: "Revise" }).click();
      await expect(page.getByRole("alert")).toContainText('Conflicting changes to shared state field "text"');
      await expect(input).toHaveValue("express");
      await input.fill("final");
      await save.click();
      await expect(output).toHaveText("final / absent");
    });

    test(`${renderer} rejects incompatible changes to a shared draft with ${fieldOrder} field order`, async ({ page }) => {
      await page.goto(`/tests/host-values.html?${renderer}&sharedChanges=${fieldOrder}`);
      const input = page.getByRole("textbox");
      const save = page.getByRole("button", { name: "Save A" });
      const revise = page.getByRole("button", { name: "Revise" });
      const alert = page.getByRole("alert");
      const output = page.locator("output");
      await input.fill("edited");
      await revise.click();
      await expect(alert).toContainText('Conflicting changes to shared state field "method"');
      await expect(input).toHaveValue("edited");
      await save.click();
      await expect(output).toHaveText("edited / absent");

      await input.fill("final");
      await revise.click();
      await expect(alert).toBeEmpty();
      await expect(input).toHaveValue("final");
      await save.click();
      await expect(output).toHaveText("final / delivery / delivery / true");
    });
  }

  for (const [collection, variant] of [["array", ""], ["map", ""], ["set", ""],
    ["array", "unkeyed"], ["set", "unkeyed"], ["array", "repeated"],
    ["array", "repeated&splitReference"], ["array", "unkeyed&repeated&splitReference"],
    ["array", "repeated&dropId"], ["array", "acrossArrays&dropId"]] as const) {
    for (const change of ["removal", "type change"]) {
      test(`${renderer} rejects a field ${change} that conflicts with a retained ${collection}${variant ? ` (${variant})` : ""}`, async ({ page }) => {
        const flags = (variant ? `&${variant}` : "") + (change === "type change" ? "&changeType" : "");
        await page.goto(`/tests/host-values.html?${renderer}&retainedCollection=${collection}${flags}`);
        const input = page.getByRole("textbox");
        const save = page.getByRole("button", { name: "Save A" });
        const output = page.locator("output");
        await input.fill("express");

        await page.getByRole("button", { name: "Revise" }).click();
        await expect(page.getByRole("alert")).toContainText('Conflicting changes to shared state field "text"');
        await expect(input).toHaveValue("express");
        await save.click();
        await expect(output).toHaveText("express");
        await input.fill("final");
        await save.click();
        await expect(output).toHaveText("final");
      });
    }
  }

  for (const collection of ["array", "map", "set"]) {
    test(`${renderer} keeps a collection draft when another route declares the same ${collection} field`, async ({ page }) => {
      await page.goto(`/tests/host-values.html?${renderer}&retainedCollection=${collection}&declareCollectionField`);
      const output = page.locator("output");
      await page.getByRole("button", { name: "Edit shared draft" }).click();
      await page.getByRole("button", { name: "Save A" }).click();
      await expect(output).toHaveText("express");
      await output.evaluate(element => { element.textContent = ""; });

      await page.getByRole("button", { name: "Revise" }).click();
      await page.getByRole("button", { name: "Save after revision" }).click();
      await expect(output).toHaveText("express");
      await expect(page.getByRole("alert")).toBeEmpty();
    });
  }

  for (const collection of ["map", "set"]) {
    test(`${renderer} rejects a ${collection} collision and saves the same draft after a valid retry`, async ({ page }) => {
      await page.goto(`/tests/host-values.html?${renderer}&collision=${collection}`);
      const input = page.getByRole("textbox");
      const save = page.getByRole("button", { name: "Save A" });
      const revise = page.getByRole("button", { name: "Revise" });
      await input.fill("edited");
      await revise.click();
      await expect(page.getByRole("alert")).toHaveText(collection === "map"
        ? /merge distinct Map keys/ : /merge distinct Set members/);
      await expect(input).toHaveValue("edited");
      await save.click();
      await expect(page.locator("output")).toHaveText("edited / absent");

      await input.fill("final");
      await revise.click();
      await expect(page.getByRole("alert")).toBeEmpty();
      await save.click();
      await expect(page.locator("output")).toHaveText(collection === "map"
        ? "final / shipping,billing / true" : "final / 2 / true");
    });
  }
}
