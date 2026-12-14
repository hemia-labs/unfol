import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";

const temporary = mkdtempSync(join(tmpdir(), "unfol-starter-test-"));
const app = join(temporary, "new app");
const cli = fileURLToPath(new URL("./create-app.mjs", import.meta.url));

after(() => rmSync(temporary, { recursive: true, force: true }));
before(() => {
  mkdirSync(app);
  execFileSync(process.execPath, [cli, "."], { cwd: app });
});

function loadVite() {
  const vite = createRequire(join(app, "package.json")).resolve("vite");
  return import(pathToFileURL(vite));
}

test("a separate DOM host uses only the packed SDK and runs offline", async () => {
  // Reuse the tarballs and build tool, but give the consumer its own dependency tree.
  const cwd = join(temporary, "consumer");
  mkdirSync(cwd);
  const starter = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
  const dependencies = {};
  for (const name of ["@unfol/core", "@unfol/generator", "@unfol/runtime"]) {
    const tarball = starter.dependencies[name].slice("file:".length);
    dependencies[name] = `file:../${basename(app)}/${tarball}`;
  }
  const manifest = { private: true, type: "module", packageManager: starter.packageManager, dependencies };
  writeFileSync(join(cwd, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(cwd, "pnpm-workspace.yaml"), `packages: ['.']\noverrides: ${JSON.stringify(dependencies)}\n`);
  execFileSync("pnpm", ["install", "--ignore-scripts"], { cwd });
  const tree = execFileSync("pnpm", ["list", "--prod", "--depth", "Infinity", "--json"], { cwd, encoding: "utf8" });
  function checkDependencies({ dependencies, optionalDependencies }) {
    for (const [name, child] of Object.entries({ ...dependencies, ...optionalDependencies })) {
      assert.doesNotMatch(child.from ?? name, /^(?:@?fevex|react(?:-dom)?|@unfol\/(?:react|zuno))(?:\/|$)/);
      checkDependencies(child);
    }
  }
  checkDependencies(JSON.parse(tree)[0]);

  const entry = join(cwd, "host.mjs");
  copyFileSync(new URL("./fixtures/dom-host.mjs", import.meta.url), entry);
  const { build } = await loadVite();
  await build({
    root: cwd, configFile: false, logLevel: "error",
    build: { lib: { entry, formats: ["iife"], name: "Host", fileName: () => "host.js" } },
  });

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true });
    const requests = [];
    page.on("request", request => requests.push(request.url()));
    await page.setContent('<main id="app"></main>');
    await page.addScriptTag({ path: join(cwd, "dist/host.js") });
    expect(await page.evaluate(() => window.start())).toBe("INVALID_SPEC");
    await page.getByRole("button", { name: "Solaris" }).click({ timeout: 3000 });
    await page.evaluate(() => window.changeBook("Dune"));
    await page.getByRole("button", { name: "Dune" }).click({ timeout: 3000 });
    assert.deepEqual(await page.evaluate(() => window.reservations), ["Solaris", "Dune"]);
    assert.deepEqual(requests, []);
  } finally {
    await browser.close();
  }
});

test("the shipped CLI switches providers without changing catalogs or replacing a valid view on failure", t => {
  const file = join(app, "view.json");
  const original = readFileSync(file, "utf8");
  t.after(() => writeFileSync(file, original));
  const ignore = readFileSync(join(app, ".gitignore"), "utf8").split("\n");
  assert.ok(ignore.includes(".env") && ignore.includes(".env.*"));
  const mock = new URL("./fixtures/provider-http.mjs", import.meta.url).href;
  for (const provider of ["openai", "anthropic"]) {
    function generate(text) {
      execFileSync(process.execPath, ["--import", mock, "generate.mjs", "Compose a view"], {
        cwd: app, stdio: "pipe",
        env: {
          ...process.env, UNFOL_PROVIDER: provider, UNFOL_MODEL: "fixture-model",
          OPENAI_API_KEY: "fake-openai", ANTHROPIC_API_KEY: "fake-anthropic", UNFOL_TEST_RESPONSE: text,
        },
      });
    }
    const spec = { schemaVersion: "1.2", id: "generated", root: {
      id: "title", type: "Heading", props: { text: provider, level: "h1" },
    } };
    generate(JSON.stringify(spec));
    const saved = readFileSync(file, "utf8");
    assert.deepEqual(JSON.parse(saved).root, spec.root);
    assert.throws(() => generate("{"), /INVALID_SPEC/);
    assert.throws(() => generate(JSON.stringify({ ...spec, root: { id: "bad", type: "Unknown" } })), /INVALID_SPEC/);
    assert.throws(() => generate(""), /MODEL_ERROR: .*HTTP 429/);
    assert.equal(readFileSync(file, "utf8"), saved);
  }
});

test("a standalone app renders manual and generated JSON with one catalog", async () => {
  assert.throws(() => execFileSync(process.execPath, [cli, "."], { cwd: app, stdio: "pipe" }), /already contains files/);

  const { createServer } = await loadVite();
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
if (process.env.UNFOL_TEST_FAIL) {
  console.error("private CLI diagnostic");
  process.exit(1);
}
if (process.env.UNFOL_TEST_EDIT) fs.writeFileSync(process.env.UNFOL_TEST_EDIT, "manual edit");
fs.writeFileSync(output, process.env.UNFOL_TEST_RESPONSE);
`, { mode: 0o755 });
    function generate(response, extraEnv = {}) {
      execFileSync(process.execPath, ["generate.mjs", "Compose a view"], {
        cwd: app, stdio: "pipe",
        env: {
          ...process.env, UNFOL_PROVIDER: undefined, PATH: temporary + delimiter + process.env.PATH,
          UNFOL_TEST_RESPONSE: JSON.stringify(response), ...extraEnv,
        },
      });
    }
    writeFileSync(file, original);
    assert.throws(() => generate(invalid), /INVALID_SPEC/);
    assert.throws(() => generate(manual, { UNFOL_TEST_FAIL: "1" }), error => {
      assert.match(error.message, /MODEL_ERROR/);
      assert.doesNotMatch(error.message, /private CLI diagnostic/);
      return true;
    });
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
    // Vite processes host and view edits asynchronously. Reopen only after both have reached the page.
    const ada = page.getByRole("row", { name: /Ada/ });
    await expect(ada).toBeVisible();
    await page.reload();
    const dialog = page.getByRole("dialog", { name: "Ficha" });
    const done = dialog.getByRole("button", { name: "Listo" });
    await ada.getByRole("button").press("Enter");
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
    const queries = join(app, "examples", "queries");
    for (const name of ["host.json", "queries.mjs", "books.json"]) copyFileSync(join(queries, name), join(app, name));
    generate(JSON.parse(readFileSync(join(queries, "view.json"), "utf8")));
    await expect(page.getByText("Atlas del cielo")).toBeVisible();
    await page.reload();
    const filter = page.getByRole("searchbox", { name: "Buscar por título" });
    await expect(page.getByText("Atlas del cielo")).toBeVisible();
    await filter.fill("árbol");
    await expect(page.getByText("Guía de árboles")).toBeVisible();
    await expect(page.getByText("Atlas del cielo")).toHaveCount(0);
    await filter.fill("desconocido");
    await expect(page.getByText("Ningún libro coincide con la búsqueda.")).toBeVisible();

    // Keep old host promises alive even after cancellation, and settle them in a known order.
    await page.addInitScript(() => {
      window.lookups = [];
      window.lookup = term => new Promise((resolve, reject) => window.lookups.push({ term, resolve, reject }));
    });
    writeFileSync(join(app, "queries.mjs"), "export const queryHandlers = { searchBooks: ({ term }) => window.lookup(term) };");
    await page.reload();
    const loading = page.getByText("Buscando libros…");
    const failed = page.getByText("No se pudieron cargar los libros.");
    await expect(loading).toBeVisible();
    await filter.fill("atlas");
    await filter.fill("aves");
    await expect.poll(() => page.evaluate(() => window.lookups.map(call => call.term))).toEqual(["", "atlas", "aves"]);
    await page.evaluate(() => window.lookups[2].resolve([{ id: "new", title: "Resultado vigente" }]));
    await expect(page.getByText("Resultado vigente")).toBeVisible();
    await page.evaluate(async () => {
      window.lookups[1].resolve([{ id: "old", title: "Resultado obsoleto" }]);
      window.lookups[0].reject(new Error("Late failure"));
      await new Promise(requestAnimationFrame);
    });
    await expect(page.getByText("Resultado vigente")).toBeVisible();
    await expect(page.getByText("Resultado obsoleto")).toHaveCount(0);
    await expect(failed).toBeHidden();
    await filter.fill("fallo");
    await expect(loading).toBeVisible();
    await expect(page.getByText("Resultado vigente")).toHaveCount(0);
    await page.evaluate(() => window.lookups.at(-1).reject(new Error("Current failure")));
    await expect(failed).toBeVisible();
    await filter.fill("otra");
    await page.evaluate(() => window.lookups.at(-1).resolve([]));
    await expect(page.getByText("Ningún libro coincide con la búsqueda.")).toBeVisible();
    await expect(failed).toBeHidden();
    await filter.fill("duplicados");
    await page.evaluate(() => window.lookups.at(-1).resolve([{ id: "x", title: "A" }, { id: "x", title: "B" }]));
    await expect(failed).toBeVisible();
    await filter.fill("anterior");
    await expect(loading).toBeVisible();
    const revision = JSON.parse(readFileSync(file, "utf8"));
    revision.root.props.title = "Biblioteca revisada";
    writeFileSync(file, JSON.stringify(revision));
    await expect(page.getByRole("heading", { name: revision.root.props.title })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.lookups.filter(call => call.term === "anterior").length)).toBe(2);
    await page.evaluate(async () => {
      window.lookups.at(-1).resolve([{ id: "revision", title: "Edición revisada" }]);
      window.lookups.at(-2).reject(new Error("Previous revision"));
      await new Promise(requestAnimationFrame);
    });
    await expect(page.getByText("Edición revisada")).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    await expect(loading).toBeVisible();
    await page.evaluate(() => window.lookups[0].resolve([{ id: "updated", title: "Nueva edición" }]));
    await expect(page.getByText("Nueva edición")).toBeVisible();
    copyFileSync(join(queries, "queries.mjs"), join(app, "queries.mjs"));
    execFileSync("pnpm", ["build"], { cwd: app, stdio: "pipe", maxBuffer: 4 * 1024 * 1024 });
  } finally {
    await browser.close();
    await server.close();
  }
});
