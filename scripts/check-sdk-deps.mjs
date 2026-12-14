import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";

function moduleSpecifier(node) {
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (ts.isImportTypeNode(node)) return node.argument.literal;
  if (!ts.isCallExpression(node)) return node.moduleSpecifier;
  const callee = node.expression;
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return node.arguments[0];
  if (ts.isIdentifier(callee) && callee.text === "require") return node.arguments[0];
}

function checkPackage(manifest, installed) {
  const directory = dirname(manifest);
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  const core = pkg.name === "@unfol/core";
  const blockedDirs = [resolve("../fevex"), resolve("apps/playground")];
  if (core) blockedDirs.push(resolve("packages/react"));

  function blockedPackage(name) {
    if (/^(?:@unfol\/playground|@?fevex)(?:[/@]|$)/.test(name)) return true;
    return core && /^(?:(?:@types\/)?react(?:-dom)?|@unfol\/react)(?:[/@]|$)/.test(name);
  }

  function isBlocked(file, name, alias, path) {
    if (blockedPackage(name) || blockedPackage(alias)) return true;
    if (!path) return false;
    const target = resolve(dirname(file), path);
    return blockedDirs.some(dir => target === dir || target.startsWith(dir + sep));
  }

  function report(location, dependency) {
    const forbidden = core ? "React, Fevex and the playground" : "Fevex and the playground";
    console.error(`${location} references ${dependency}. Keep ${pkg.name} independent of ${forbidden}.`);
    process.exitCode = 1;
  }

  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, version] of Object.entries(pkg[field] ?? {})) {
      const alias = version.match(/^(?:npm|workspace):(.+)/)?.[1];
      const path = version.replace(/^(?:file|link|workspace):/, "");
      if (isBlocked(manifest, name, alias, path)) report(`${manifest} (${field})`, `${name} (${version})`);
    }
  }

  function checkTree({ dependencies, optionalDependencies }, chain) {
    for (const [name, child] of Object.entries({ ...dependencies, ...optionalDependencies })) {
      const dependency = child.from ?? name;
      if (isBlocked(manifest, name, dependency, child.path)) report(chain, dependency);
      else checkTree(child, `${chain} -> ${dependency}`);
    }
  }

  if (!installed) throw new Error(`Missing production dependency tree for ${pkg.name}`);
  checkTree(installed, pkg.name);

  const { options } = ts.getParsedCommandLineOfConfigFile(resolve(directory, "tsconfig.json"), {}, ts.sys);
  // Adding local imports to the set follows files outside src and handles cycles.
  const files = new Set(globSync(`${directory}/src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`));
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    function checkImport(name, pos) {
      const { resolvedModule: target } = ts.resolveModuleName(name, resolve(file), options, ts.sys);
      if (isBlocked(file, name, target?.packageId?.name, target?.resolvedFileName ?? name)) {
        const { line } = source.getLineAndCharacterOfPosition(pos);
        report(`${file}:${line + 1}`, name);
      } else if (target && !target.isExternalLibraryImport && target.extension !== ts.Extension.Json) {
        files.add(relative(process.cwd(), target.resolvedFileName));
      }
    }
    for (const ref of [...source.typeReferenceDirectives, ...source.referencedFiles]) checkImport(ref.fileName, ref.pos);
    ts.forEachChild(source, function visit(node) {
      const specifier = moduleSpecifier(node);
      if (specifier && ts.isStringLiteralLike(specifier)) checkImport(specifier.text, specifier.getStart(source));
      ts.forEachChild(node, visit);
    });
  }
}

const args = ["--filter", "./packages/*", "list", "--prod", "--depth", "Infinity", "--json"];
const packages = JSON.parse(execFileSync("pnpm", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
for (const manifest of globSync("packages/*/package.json")) {
  checkPackage(manifest, packages.find(pkg => pkg.path === resolve(dirname(manifest))));
}
