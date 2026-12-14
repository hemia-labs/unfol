import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const destination = process.argv[2];
if (!destination) throw new Error('Provide an output directory for the Fevex integration.');
const root = fileURLToPath(new URL('..', import.meta.url));
const output = resolve(destination);
const temporary = mkdtempSync(join(tmpdir(), 'unfol-packs-'));
const packages = ['core', 'runtime', 'generator'];
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, stdio: 'inherit' });

try {
  run('pnpm', ['-r', ...packages.flatMap((name) => ['--filter', `@unfol/${name}`]), 'build']);
  const tarballs = packages.map((name) => {
    const directory = join(root, 'packages', name);
    const { version } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    run('pnpm', ['pack', '--pack-destination', temporary], directory);
    return join(temporary, `unfol-${name}-${version}.tgz`);
  });
  writeFileSync(join(temporary, 'package.json'), '{"private":true,"type":"module"}\n');
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...tarballs], temporary);
  run(process.execPath, ['--input-type=module', '-e',
    `await Promise.all(${JSON.stringify(packages.map((name) => `@unfol/${name}`))}.map(name => import(name)))`], temporary);

  mkdirSync(output, { recursive: true });
  const entries = [
    ['runtime', 'browser', [
      'export * from "@unfol/runtime";',
      'export { createQueryHost } from "@unfol/core";',
      'export { createStarterCatalog, createStarterComponents } from "@unfol/runtime/starter";',
    ]],
    ['generator', 'node', [
      'export * from "@unfol/generator";',
      'export { validateSpec, planViewQueries, executeInMemoryQuery } from "@unfol/core";',
      `export { completeWithCodex } from ${JSON.stringify(join(root, 'starters/web/codex.mjs'))};`,
    ]],
  ];
  for (const [name, target, exports] of entries) {
    const entry = join(temporary, `${name}.mjs`);
    writeFileSync(entry, exports.join('\n'));
    run('bun', ['build', '--target', target, '--outfile', join(output, `${name}.mjs`), entry], temporary);
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
