// Order matters when publishing the exact workspace pins produced by pnpm pack.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export const directories = ["core", "generator", "runtime", "react", "zuno"];
export const packages = directories.map(dir => {
  const pkg = JSON.parse(readFileSync(`packages/${dir}/package.json`, "utf8"));
  assert.equal(pkg.name, `@unfol/${dir}`);
  assert.ok(!pkg.private);
  return pkg;
});
export const version = packages[0].version;
for (const pkg of packages) assert.equal(pkg.version, version, `Version mismatch for ${pkg.name}`);
export const archiveName = pkg => `${pkg.name.slice(1).replace("/", "-")}-${pkg.version}.tgz`;
