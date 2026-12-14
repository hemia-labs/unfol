import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { archiveName, packages, version } from "./sdk.mjs";

const registry = "https://registry.npmjs.org/";
const alpha = /^\d+\.\d+\.\d+-alpha\.\d+$/;

export function inspect(directory) {
  assert.match(version, alpha, "Review the channel policy before leaving alpha");
  return packages.map(pkg => {
    const file = resolve(directory, archiveName(pkg));
    const manifest = JSON.parse(execFileSync("tar", ["-xOf", file, "package/package.json"], { encoding: "utf8" }));
    assert.equal(manifest.name, pkg.name);
    assert.equal(manifest.version, version);
    assert.ok(!manifest.private);
    assert.equal(manifest.publishConfig.access, "public");
    assert.equal(manifest.publishConfig.tag, "next");
    assert.equal(manifest.repository.url, "git+https://github.com/hemia-labs/unfol.git");
    const integrity = "sha512-" + createHash("sha512").update(readFileSync(file)).digest("base64");
    console.log(pkg.name, version, integrity);
    return { name: pkg.name, file, integrity };
  });
}

export function verified(item, metadata, waiting = false) {
  const current = metadata["dist-tags"]?.next;
  const existing = metadata.versions?.[version];
  if (current) {
    assert.match(current, alpha, "Unexpected npm next channel");
    assert.ok(current.localeCompare(version, "en", { numeric: true }) <= 0, "Refusing to roll back next");
  }
  if (existing) {
    assert.equal(existing.dist.integrity, item.integrity, `Different content already published for ${item.name}`);
    if (current === version) return true;
    assert.ok(waiting, `Review the next tag for ${item.name}`);
  }
  return false;
}

async function metadata(item) {
  const response = await fetch(registry + item.name.replace("/", "%2f"), { signal: AbortSignal.timeout(30000) });
  assert.notEqual(response.status, 404, `Complete the first npm publication and configure trust for ${item.name}`);
  assert.ok(response.ok, `Registry lookup for ${item.name} returned ${response.status}`);
  return response.json();
}

export async function publishBatch(batch, lookup, publish, pause = sleep) {
  // Check the whole batch before the first irreversible write.
  for (const item of batch) verified(item, await lookup(item));
  for (const item of batch) {
    if (verified(item, await lookup(item))) continue;
    await publish(item);
    for (let count = 0; count < 180; count++) {
      if (verified(item, await lookup(item), true)) break;
      assert.ok(count < 179, `Check registry validation for ${item.name} before retrying`);
      await pause(10000);
    }
  }
}

if (import.meta.main) {
  const [command, directory] = process.argv.slice(2);
  const batch = inspect(directory);
  function npm(item) {
    execFileSync("npm", ["publish", item.file, "--ignore-scripts", "--access", "public",
      "--tag", "next", "--registry", registry, ...(command === "dry-run" ? ["--dry-run"] : [])],
    { stdio: "inherit", cwd: resolve(directory) });
  }
  if (command === "dry-run") batch.forEach(npm);
  else if (command === "publish") {
    assert.equal(process.env.GITHUB_REPOSITORY, "hemia-labs/unfol");
    assert.equal(process.env.GITHUB_REF, "refs/heads/main");
    assert.equal(process.env.GITHUB_EVENT_NAME, "push");
    assert.ok(process.env.ACTIONS_ID_TOKEN_REQUEST_URL, "GitHub OIDC is required");
    await publishBatch(batch, metadata, npm);
  } else throw new Error("Use dry-run or publish with a directory of tested archives");
}
