import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("SDK checks distinguish host dependencies from legitimate React imports", t => {
  const cwd = mkdtempSync(join(tmpdir(), "unfol-deps-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (path, value) => writeFileSync(join(cwd, path), value);
  const checker = fileURLToPath(new URL("./check-sdk-deps.mjs", import.meta.url));
  const check = () => spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });
  write("pnpm-workspace.yaml", "packages: ['packages/*', 'tools/*']\n");
  const { packageManager } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  write("package.json", JSON.stringify({ private: true, packageManager }));

  function workspace(path, name, dependencies = {}) {
    mkdirSync(join(cwd, path, "src"), { recursive: true });
    write(`${path}/package.json`, JSON.stringify({ name, version: "1.0.0", dependencies }));
    write(`${path}/tsconfig.json`, "{}");
    write(`${path}/src/index.ts`, "");
  }

  workspace("packages/core", "@unfol/core");
  workspace("packages/react", "@unfol/react");
  workspace("packages/extra", "@unfol/extra", { bridge: "workspace:*" });
  workspace("tools/bridge", "bridge");
  workspace("tools/host", "@fevex/core");
  const install = () => execFileSync("pnpm", ["install", "--offline", "--ignore-scripts", "--no-frozen-lockfile"], { cwd });
  install();
  write("packages/react/src/index.ts", 'import "react"; import "fevex-like"; // import "fevex"');
  const clean = check();
  assert.equal(clean.status, 0, clean.stderr);

  workspace("tools/bridge", "bridge", { "@fevex/core": "workspace:*" });
  install();
  write("packages/react/package.json", JSON.stringify({
    name: "@unfol/react",
    peerDependencies: { alias: "npm:@fevex/browser@1" },
    devDependencies: { host: "link:../../../fevex/packages/fevex" },
  }));
  write("packages/core/src/index.ts", 'import "react/jsx-runtime";');
  write("packages/react/src/index.ts", 'export * from "@fevex/core";');
  write("packages/extra/src/index.ts", 'import("fevex/tools");');
  const blocked = check();
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /core\/src\/index.ts:1 references react\/jsx-runtime/);
  assert.match(blocked.stderr, /react\/package.json .*peerDependencies.*alias .*@fevex\/browser/);
  assert.match(blocked.stderr, /react\/package.json .*devDependencies.*host .*link:.*fevex/);
  assert.match(blocked.stderr, /react\/src\/index.ts:1 references @fevex\/core/);
  assert.match(blocked.stderr, /extra\/src\/index.ts:1 references fevex\/tools/);
  assert.match(blocked.stderr, /@unfol\/extra -> bridge references @fevex\/core/);
});
