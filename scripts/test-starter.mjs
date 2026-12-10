import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";

test("a standalone app renders manual and generated JSON with one catalog", async t => {
  const temporary = mkdtempSync(join(tmpdir(), "unfol-starter-test-"));
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  const app = join(temporary, "new app");
  mkdirSync(app);
  const cli = fileURLToPath(new URL("./create-app.mjs", import.meta.url));
  execFileSync(process.execPath, [cli, "."], { cwd: app });
  assert.throws(() => execFileSync(process.execPath, [cli, "."], { cwd: app, stdio: "pipe" }), /already contains files/);

  const vite = createRequire(join(app, "package.json")).resolve("vite");
  const { createServer } = await import(pathToFileURL(vite));
  const server = await createServer({ root: app, server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(server.resolvedUrls.local[0]);
    const note = page.getByRole("textbox", { name: "Note" });
    const clear = page.getByRole("button", { name: "Clear note" });
    await note.fill("Keep my draft");
    await clear.press("Enter");
    await expect(note).toHaveValue("");
    await expect(clear).toBeDisabled();

    const file = join(app, "view.json");
    const original = readFileSync(file, "utf8");
    await note.fill("Still here");
    writeFileSync(file, "{");
    await expect(page.getByRole("alert")).toContainText("view.json");
    await expect(note).toHaveValue("Still here");
    const manual = JSON.parse(original);
    manual.root.props.title = "Edited by hand";
    writeFileSync(file, JSON.stringify(manual));
    await expect(page.getByRole("heading", { name: "Edited by hand" })).toBeVisible();
    await expect(page.getByRole("alert")).toBeHidden();

    const invalid = structuredClone(manual);
    invalid.root.children[0].type = "Unknown";
    writeFileSync(file, JSON.stringify(invalid));
    await expect(page.getByRole("alert")).toContainText("root.children[0].type");

    // Substitute only the external model process in CI. Exercise the shipped CLI and validator.
    const agent = join(temporary, "codex");
    writeFileSync(agent, `#!/usr/bin/env node
const fs = require("node:fs");
const prompt = fs.readFileSync(0, "utf8");
if (!prompt.includes("Visual catalog:") || !prompt.includes('"Textarea"')) process.exit(1);
const output = process.argv[process.argv.indexOf("--output-last-message") + 1];
if (process.env.UNFOL_TEST_EDIT) fs.writeFileSync(process.env.UNFOL_TEST_EDIT, "manual edit");
fs.writeFileSync(output, process.env.UNFOL_TEST_RESPONSE);
`, { mode: 0o755 });
    function generate(response, extraEnv = {}) {
      execFileSync(process.execPath, ["generate.mjs", "Compose a view"], {
        cwd: app, stdio: "pipe",
        env: { ...process.env, PATH: temporary + delimiter + process.env.PATH, UNFOL_TEST_RESPONSE: JSON.stringify(response), ...extraEnv },
      });
    }
    writeFileSync(file, original);
    assert.throws(() => generate(invalid), /INVALID_SPEC/);
    assert.equal(readFileSync(file, "utf8"), original);
    assert.throws(() => generate(manual, { UNFOL_TEST_EDIT: file }), /view.json changed/);
    assert.equal(readFileSync(file, "utf8"), "manual edit");
    rmSync(file);
    generate({ schemaVersion: "1.2", id: "generated", root: {
      id: "title", type: "Heading", props: { text: "Generated from the catalog", level: "h1" },
    } });
    await expect(page.getByRole("heading", { name: "Generated from the catalog" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Generated from the catalog" })).toBeVisible();
    const selection = join(app, "examples", "selection");
    copyFileSync(join(selection, "host.json"), join(app, "host.json"));
    generate(JSON.parse(readFileSync(join(selection, "view.json"), "utf8")));
    await page.reload();
    const dialog = page.getByRole("dialog", { name: "Ficha" });
    const done = dialog.getByRole("button", { name: "Listo" });
    await page.getByRole("row", { name: /Ada/ }).getByRole("button").press("Enter");
    await expect(dialog).toContainText("A-17");
    await expect(dialog).toContainText("Ada");
    await expect(done).toBeDisabled();
    await dialog.getByRole("textbox", { name: "Nota" }).fill("Revisada");
    await expect(done).toBeEnabled();
    await done.click();
    await expect(dialog).toBeHidden();
    await page.getByRole("row", { name: /Lin/ }).getByRole("button").click();
    await expect(dialog).toContainText("Lin");
    await expect(dialog).toContainText("B-22");
    await expect(dialog.getByRole("textbox")).toHaveValue("");
    await expect(done).toBeEnabled();
    await done.press("Enter");
    await expect(dialog).toBeHidden();
    execFileSync("pnpm", ["build"], { cwd: app, stdio: "pipe", maxBuffer: 4 * 1024 * 1024 });
  } finally {
    await browser.close();
    await server.close();
  }
});
