import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fevex = resolve(process.env.FEVEX_REPO ?? join(root, '../fevex'));
const nextTypes = join(fevex, 'examples/next-playground/next-env.d.ts');
const originalNextTypes = readFileSync(nextTypes, 'utf8');
const temporary = mkdtempSync(join(tmpdir(), 'unfol-fevex-'));
const env = { ...process.env, FEVEX_REPO: fevex, UNFOL_E2E_DIR: temporary };
const run = (command, args, cwd) => execFileSync(command, args, { cwd, env, stdio: 'inherit' });

try {
  // Build core first, then the workspace dependencies used by the Nest host.
  for (const name of ['fevex', 'browser', 'deepseek', 'mcp', 'openai', 'openapi', 'sqlite']) {
    run('bun', ['run', '--cwd', `packages/${name}`, 'build'], fevex);
  }
  run(process.execPath, ['scripts/prepare-fevex.mjs', join(temporary, 'unfol')], root);
  run('pnpm', ['exec', 'playwright', 'test', '--config', 'playwright.fevex.config.ts', ...process.argv.slice(2)], root);
} catch (error) {
  process.exitCode = error.status ?? 1;
} finally {
  rmSync(temporary, { recursive: true, force: true });
  // Next rewrites this tracked stub for a separate dev build. Preserve local edits.
  const testNextTypes = originalNextTypes.replace(
    /import "\.\/\.[^"]+\/types\/routes\.d\.ts";/u,
    'import "./.next-unfol-e2e/dev/types/routes.d.ts";',
  );
  if (testNextTypes !== originalNextTypes && readFileSync(nextTypes, 'utf8') === testNextTypes) {
    writeFileSync(nextTypes, originalNextTypes);
  }
}
