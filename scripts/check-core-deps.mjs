import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";

const manifest = "packages/core/package.json";
const core = JSON.parse(readFileSync(manifest, "utf8"));
// Match package names, subpaths and versioned aliases.
const blockedPackage = /^(?:(?:@types\/)?react(?:-dom)?|@unfol\/(?:react|playground)|@?fevex)(?:[/@]|$)/;
const blockedDirs = ["packages/react", "apps/playground", "../fevex"].map(path => resolve(path));

function isBlocked(file, name, alias, path) {
  if (blockedPackage.test(name) || blockedPackage.test(alias)) return true;
  if (!path) return false;
  const target = resolve(dirname(file), path);
  return blockedDirs.some(dir => target === dir || target.startsWith(dir + sep));
}

function report(location, dependency) {
  console.error(`${location} references ${dependency}. Keep @unfol/core independent of React, Fevex and the playground.`);
  process.exitCode = 1;
}

for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
  for (const [name, version] of Object.entries(core[field] ?? {})) {
    const alias = version.match(/^(?:npm|workspace):(.+)/)?.[1];
    const path = version.match(/^(?:file|link|workspace):(.+)/)?.[1];
    if (isBlocked(manifest, name, alias, path)) report(`${manifest} (${field})`, `${name} (${version})`);
  }
}

function checkTree({ dependencies, optionalDependencies }, chain) {
  for (const [name, child] of Object.entries({ ...dependencies, ...optionalDependencies })) {
    const dependency = child.from ?? name; // pnpm retains the original name for aliases.
    if (blockedPackage.test(dependency)) report(chain, dependency);
    else checkTree(child, `${chain} -> ${dependency}`);
  }
}

const args = ["--filter", core.name, "list", "--prod", "--depth", "Infinity", "--json"];
const [installed] = JSON.parse(execFileSync("pnpm", args, { encoding: "utf8" }));
checkTree(installed, core.name);

function moduleSpecifier(node) {
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (ts.isImportTypeNode(node)) return node.argument.literal;
  if (!ts.isCallExpression(node)) return node.moduleSpecifier;
  const callee = node.expression;
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return node.arguments[0];
  if (ts.isIdentifier(callee) && callee.text === "require") return node.arguments[0];
}

const { options } = ts.getParsedCommandLineOfConfigFile("packages/core/tsconfig.json", {}, ts.sys);
// Adding local imports to the set follows files outside src and handles cycles.
const files = new Set(globSync("packages/core/src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"));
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
