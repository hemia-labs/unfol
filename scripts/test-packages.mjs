import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";

const readJson = path => JSON.parse(readFileSync(path, "utf8"));

// Installing the whole SDK together can hide a missing dependency in one tarball.
function checkImports(directory) {
  const pkg = readJson(join(directory, "package.json"));
  const declared = { ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
  const dist = join(directory, "dist");
  for (const file of readdirSync(dist)) {
    if (!file.endsWith(".mjs") && !file.endsWith(".d.mts")) continue;
    const code = readFileSync(join(dist, file), "utf8");
    for (const { fileName } of ts.preProcessFile(code, true, true).importedFiles) {
      if (fileName.startsWith(".") || isBuiltin(fileName)) continue;
      const name = fileName.split("/").slice(0, fileName.startsWith("@") ? 2 : 1).join("/");
      assert.ok(name === pkg.name || Object.hasOwn(declared, name),
        `${pkg.name}/dist/${file} imports ${fileName} without declaring ${name}`);
    }
  }
}

const packages = ["core", "generator", "runtime", "react", "zuno"].map(name => {
  const source = readJson(`packages/${name}/package.json`);
  assert.equal(source.name, `@unfol/${name}`);
  return source;
});
const version = packages[0].version;
for (const dir of [".", "apps/playground", "starters/web"]) {
  assert.equal(readJson(`${dir}/package.json`).private, true, `${dir} must stay private`);
}

const cwd = mkdtempSync(join(tmpdir(), "unfol-npm-"));
const archives = [];
const tar = (...args) => execFileSync("tar", args, { cwd, encoding: "utf8" });

try {
  const filters = packages.flatMap(pkg => ["--filter", pkg.name]);
  execFileSync("pnpm", [...filters, "-r", "pack", "--pack-destination", cwd], { stdio: "inherit" });
  for (const source of packages) {
    const archive = `${source.name.slice(1).replace("/", "-")}-${source.version}.tgz`;
    const pkg = JSON.parse(tar("-xOf", archive, "package/package.json"));
    assert.equal(pkg.name, source.name);
    assert.ok(!pkg.private, `${pkg.name} is private`);
    assert.equal(pkg.version, version);
    assert.notEqual(pkg.version, "0.0.0");
    assert.equal(pkg.publishConfig.access, "public");
    if (version.includes("-")) assert.equal(pkg.publishConfig.tag, "next");
    assert.equal(pkg.license, "MIT");
    const license = tar("-xOf", archive, "package/LICENSE");
    assert.match(license, /Unfol contributors/);
    if (pkg.name === "@unfol/zuno") assert.match(license, /ZUNO/);
    assert.deepEqual(Object.keys(pkg.exports).sort(), Object.keys(source.exports).sort());
    const files = tar("-tzf", archive).trim().split("\n");
    assert.ok(files.includes("package/README.md"), `${pkg.name} needs a README`);
    for (const file of files) {
      assert.match(file, /^package\/(package\.json|README\.md|LICENSE|dist\/[\w.-]+\.(mjs|d\.mts)|[\w-]+\.css)$/);
    }
    for (const [key, entry] of Object.entries(pkg.exports)) {
      const css = key.endsWith(".css");
      if (css) assert.equal(entry, key);
      else {
        assert.match(entry.import, /^\.\/dist\/.+\.mjs$/);
        assert.match(entry.types, /^\.\/dist\/.+\.d\.mts$/);
      }
      for (const path of css ? [entry] : [entry.import, entry.types]) {
        assert.ok(files.includes(`package/${path.slice(2)}`), `${pkg.name} is missing ${path}`);
      }
    }
    for (const field of ["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"]) {
      assert.deepEqual(Object.keys(pkg[field] ?? {}).sort(), Object.keys(source[field] ?? {}).sort());
      for (const [name, range] of Object.entries(pkg[field] ?? {})) {
        assert.doesNotMatch(range, /^(workspace|file|link):/);
        if (name.startsWith("@unfol/")) assert.equal(range, version, `${pkg.name} -> ${name}`);
      }
    }
    archives.push(archive);
  }

  // npm must resolve the packed dependency graph without pnpm links or overrides.
  const { react, "react-dom": reactDom } = readJson("starters/web/package.json").dependencies;
  const { typescript } = readJson("package.json").devDependencies;
  const reactTypes = readJson("packages/react/package.json").devDependencies["@types/react"];
  const manifest = join(cwd, "package.json");
  writeFileSync(manifest, JSON.stringify({
    private: true, type: "module", dependencies: { react, "react-dom": reactDom },
    devDependencies: { typescript, "@types/react": reactTypes },
  }));
  copyFileSync("scripts/fixtures/npm-consumer.mts", join(cwd, "consumer.mts"));
  // Keep pnpm-specific options out of the consumer's npm configuration.
  const env = { ...process.env };
  delete env.npm_config_npm_globalconfig;
  delete env.npm_config_verify_deps_before_run;
  delete env.npm_config__jsr_registry;
  const run = (cmd, args) => execFileSync(cmd, args, { cwd, env, stdio: "inherit" });
  run("npm", ["install", "--strict-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund", ...archives.map(a => `./${a}`)]);
  for (const pkg of packages) checkImports(join(cwd, "node_modules", pkg.name));
  run("npm", ["ls", "--all", "--omit=dev"]);
  run(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit", "--strict", "--module", "NodeNext", "--target", "ES2022", "consumer.mts"]);
  run(process.execPath, ["consumer.mts"]);
  const resolve = createRequire(manifest).resolve;
  for (const file of ["styles.css", "theme.css"]) {
    assert.ok(readFileSync(resolve(`@unfol/zuno/${file}`), "utf8").length);
  }
  assert.match(readFileSync(join(cwd, "node_modules/@unfol/zuno/zuno-tokens.css"), "utf8"), /--/);

  // Only keep the exact archives that passed, in a new directory.
  const output = process.argv[2];
  if (output) {
    mkdirSync(output);
    for (const archive of archives) copyFileSync(join(cwd, archive), join(output, archive));
  }
  console.log(`Verified ${archives.length} Unfol ${version} tarballs with npm, TypeScript and Node.`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
