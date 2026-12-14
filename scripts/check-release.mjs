import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { directories, packages, version } from "./sdk.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const changeset = /^\.changeset\/(?!README\.md$)[^/]+\.md$/;

export function checkRelease(base) {
  assert.match(base, /^[0-9a-f]{40}$/);
  const files = git("diff", "--no-renames", "--name-only", base, "HEAD").split("\n");
  const previous = path => git("show", `${base}:${path}`);
  const before = directories.map(dir => JSON.parse(previous(`packages/${dir}/package.json`)));

  if (before.some(pkg => pkg.version !== version)) {
    // Only a complete, version-only Changesets batch can reach npm.
    assert.match(version, /^\d+\.\d+\.\d+-alpha\.\d+$/);
    assert.ok(version.localeCompare(before[0].version, "en", { numeric: true }) > 0, "Expected a newer alpha");
    const allowed = new Set();
    const consumed = git("ls-tree", "-r", "--name-only", base, ".changeset").split("\n").filter(f => changeset.test(f));
    assert.ok(consumed.length, "A release must consume pending changesets");
    for (const path of consumed) {
      const archived = path.replace(".changeset/", ".changeset/pre/");
      assert.ok(files.includes(path) && files.includes(archived), `Missing Changesets move for ${path}`);
      assert.equal(readFileSync(archived, "utf8").trim(), previous(path));
      allowed.add(path);
      allowed.add(archived);
    }
    for (const [i, dir] of directories.entries()) {
      const manifest = `packages/${dir}/package.json`;
      const changelog = `packages/${dir}/CHANGELOG.md`;
      assert.ok(files.includes(manifest) && files.includes(changelog), `Incomplete release for ${dir}`);
      assert.deepEqual(packages[i], { ...before[i], version }, `Unexpected edits to ${manifest}`);
      assert.ok(readFileSync(changelog, "utf8").split("\n").includes(`## ${version}`));
      allowed.add(manifest);
      allowed.add(changelog);
    }
    for (const file of files) assert.ok(allowed.has(file), `Unexpected file in release PR: ${file}`);
    return true;
  }

  const changed = directories.filter(dir => files.some(file => file.startsWith(`packages/${dir}/`) &&
    !/\.(test|spec)\.[cm]?[jt]sx?$|\/(tests?|__tests__)\//.test(file)));
  const notes = files.filter(f => changeset.test(f));
  if (!changed.length && !notes.length) return false;
  const temp = mkdtempSync(join(tmpdir(), "unfol-changeset-"));
  try {
    const output = join(temp, "status.json");
    execFileSync("pnpm", ["exec", "changeset", "status", "--since", base, "--output", output], { stdio: "inherit" });
    const { changesets } = JSON.parse(readFileSync(output, "utf8"));
    const covered = new Set(changesets.filter(note => notes.includes(`.changeset/${note.id}.md`))
      .flatMap(note => note.releases.map(pkg => pkg.name)));
    for (const dir of changed) assert.ok(covered.has(`@unfol/${dir}`), `Add a changeset for @unfol/${dir}`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return false;
}

if (import.meta.main) {
  const release = checkRelease(process.argv[2]);
  console.log(`Version-only release: ${release}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `release=${release}\n`);
}
