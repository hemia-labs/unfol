import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";

const manifest = "packages/core/package.json";
const core = JSON.parse(readFileSync(manifest, "utf8"));
const forbidden = /^(?:react|react-dom|@types\/react(?:-dom)?|@unfol\/(?:react|playground)|fevex|@fevex)(?:\/|@|$)/;
const forbiddenPaths = ["packages/react", "apps/playground", "../fevex"].map(path => resolve(path));

function isForbiddenPath(path) {
  return forbiddenPaths.some(dir => path === dir || path.startsWith(dir + sep));
}

function report(location, dependency) {
  console.error(`${location} references ${dependency}. Keep @unfol/core independent of React, Fevex and the playground.`);
  process.exitCode = 1;
}

for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
  for (const [name, version] of Object.entries(core[field] ?? {})) {
    const alias = version.match(/^(?:npm|workspace):(.+)/)?.[1];
    const path = version.match(/^(?:file|link|workspace):(.+)/)?.[1];
    if (forbidden.test(name) || forbidden.test(alias) || (path && isForbiddenPath(resolve(dirname(manifest), path)))) {
      report(`${manifest} (${field})`, `${name} (${version})`);
    }
  }
}

// pnpm reports the original package name in "from" for aliased dependencies.
function checkTree(node, chain) {
  for (const [name, child] of Object.entries({ ...node.dependencies, ...node.optionalDependencies })) {
    const dependency = child.from ?? name;
    if (forbidden.test(dependency)) report(chain, dependency);
    else checkTree(child, `${chain} -> ${dependency}`);
  }
}

const [installed] = JSON.parse(execFileSync("pnpm", [
  "--filter", core.name, "list", "--prod", "--depth", "Infinity", "--json",
], { encoding: "utf8" }));
checkTree(installed, core.name);

const { options } = ts.getParsedCommandLineOfConfigFile("packages/core/tsconfig.json", {}, ts.sys);

function moduleSpecifier(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal;
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) {
      return node.arguments[0];
    }
  }
}

// Follow local imports outside src as well. The set visits each file once, even in a cycle.
const files = new Set(globSync("packages/core/src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"));
for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  function checkImport(name, pos) {
    const { resolvedModule } = ts.resolveModuleName(name, resolve(file), options, ts.sys);
    const target = resolve(dirname(file), resolvedModule?.resolvedFileName ?? name);
    if (forbidden.test(name) || forbidden.test(resolvedModule?.packageId?.name) || isForbiddenPath(target)) {
      const { line } = source.getLineAndCharacterOfPosition(pos);
      report(`${file}:${line + 1}`, name);
    } else if (resolvedModule && !resolvedModule.isExternalLibraryImport && resolvedModule.extension !== ts.Extension.Json) {
      files.add(relative(process.cwd(), target));
    }
  }
  for (const ref of [...source.typeReferenceDirectives, ...source.referencedFiles]) checkImport(ref.fileName, ref.pos);
  ts.forEachChild(source, function visit(node) {
    const specifier = moduleSpecifier(node);
    if (specifier && ts.isStringLiteralLike(specifier)) checkImport(specifier.text, specifier.getStart(source));
    ts.forEachChild(node, visit);
  });
}
