import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { publishBatch, verified } from "./release.mjs";
import { directories, packages, version } from "./sdk.mjs";

const batch = packages.map(({ name }) => ({ name, integrity: "sha512-" + name }));
const published = item => ({
  versions: { [version]: { dist: { integrity: item.integrity } } },
  "dist-tags": { next: version },
});

test("only Hemia's version branch in this repository gets the Gitflow exemption", () => {
  const status = (author, repo) => spawnSync(process.execPath, ["scripts/check-branch.mjs"], {
    env: { ...process.env, GITHUB_HEAD_REF: "changeset-release/main", PR_AUTHOR: author, PR_REPOSITORY: repo },
  }).status;
  assert.equal(status("hemia-ci[bot]", "hemia-labs/unfol"), 0);
  assert.equal(status("other", "hemia-labs/unfol"), 1);
  assert.equal(status("hemia-ci[bot]", "fork/unfol"), 1);
});

test("a real Changesets alpha batch passes only when complete and free of source edits", t => {
  const cwd = mkdtempSync(join(tmpdir(), "unfol-release-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const git = (...args) => run("git", "-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...args);
  const commit = () => { git("add", "."); git("commit", "-qm", "test"); };
  const check = base => run(process.execPath, "scripts/check-release.mjs", base);
  git("init", "-q", "-b", "main");
  for (const dir of [".changeset", "scripts", ...directories.map(dir => `packages/${dir}`)]) {
    mkdirSync(join(cwd, dir), { recursive: true });
  }
  for (const path of ["package.json", "pnpm-workspace.yaml", ".gitignore", ".changeset/config.json",
    ".changeset/pre.json", "scripts/check-release.mjs", "scripts/sdk.mjs", ...directories.map(dir => `packages/${dir}/package.json`)]) {
    copyFileSync(path, join(cwd, path));
  }
  symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "dir");
  commit();
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, "packages/core/example.ts"), "export {};");
  commit();
  assert.throws(() => check(base));
  writeFileSync(join(cwd, ".changeset/test.md"), '---\n"@unfol/core": patch\n---\n\nTest patch.\n');
  commit();
  assert.match(check(base), /Version-only release: false/);
  const source = git("rev-parse", "HEAD");
  run(process.execPath, "node_modules/@changesets/cli/bin.js", "version");
  commit();
  assert.match(check(source), /Version-only release: true/);
  assert.throws(() => check(base), /must consume pending changesets/);
  git("rm", "-q", "packages/core/CHANGELOG.md");
  commit();
  assert.throws(() => check(source), /Incomplete release/);
  writeFileSync(join(cwd, "packages/core/CHANGELOG.md"), git("show", "HEAD~1:packages/core/CHANGELOG.md"));
  writeFileSync(join(cwd, "packages/core/example.ts"), "export const x = 1;");
  commit();
  assert.throws(() => check(source), /Unexpected file/);
});

test("preflight checks every archive before writing the first version", async () => {
  const writes = [];
  const conflict = published({ integrity: "different" });
  await assert.rejects(publishBatch(batch, item => item === batch.at(-1) ? conflict : {}, item => writes.push(item)), /Different content/);
  assert.deepEqual(writes, []);
  assert.throws(() => verified(batch[0], { "dist-tags": { next: "999.0.0-alpha.1" } }), /roll back/);
  assert.throws(() => verified(batch[0], { ...published(batch[0]), "dist-tags": {} }), /Review the next tag/);
});

test("a retry skips matching versions and waits for next before publishing dependents", async () => {
  const ready = new Set([batch[0]]);
  const writes = [];
  let waiting;
  await publishBatch(batch, item => ready.has(item) ? published(item) : {}, item => {
    assert.equal(waiting, undefined);
    writes.push(item);
    waiting = item;
  }, () => {
    ready.add(waiting);
    waiting = undefined;
  });
  assert.deepEqual(writes, batch.slice(1));
  assert.equal(ready.size, 5);
});
