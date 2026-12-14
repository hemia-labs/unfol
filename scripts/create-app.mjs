import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const packages = ["core", "runtime", "generator", "react", "zuno"];

function run(args, cwd) {
  execFileSync("pnpm", args, { cwd, stdio: "inherit" });
}

function requireEmpty(directory) {
  if (existsSync(directory) && readdirSync(directory).some(name => name !== ".git")) {
    throw new Error(`Choose an empty directory. ${directory} already contains files.`);
  }
}

function createApp(destination) {
  if (!destination) throw new Error("Usage: pnpm create:app <empty-directory>");
  const output = resolve(destination);
  requireEmpty(output);
  const staging = mkdtempSync(join(tmpdir(), "unfol-app-"));
  try {
    // A developer may have tested the template locally with private credentials.
    cpSync(join(root, "starters/web"), staging, {
      recursive: true,
      filter(source) {
        const name = basename(source);
        return name !== ".env" && !name.startsWith(".env.");
      },
    });
    const vendor = join(staging, "vendor");
    mkdirSync(vendor);
    const manifest = JSON.parse(readFileSync(join(staging, "package.json"), "utf8"));
    run(["-r", ...packages.flatMap(name => ["--filter", `@unfol/${name}`]), "build"], root);
    const overrides = {};
    for (const name of packages) {
      const cwd = join(root, "packages", name);
      const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
      run(["pack", "--pack-destination", vendor], cwd);
      const archive = `file:vendor/unfol-${name}-${pkg.version}.tgz`;
      manifest.dependencies[pkg.name] = archive;
      overrides[pkg.name] = archive;
    }
    writeFileSync(join(staging, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    // A local workspace also isolates apps created inside another pnpm workspace.
    writeFileSync(join(staging, "pnpm-workspace.yaml"), `packages: ['.']\noverrides: ${JSON.stringify(overrides)}\n`);
    writeFileSync(join(staging, ".gitignore"), "node_modules/\ndist/\n.env\n.env.*\n");
    requireEmpty(output);
    cpSync(staging, output, { recursive: true, force: false, errorOnExist: true });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  run(["install", "--no-frozen-lockfile"], output);
  console.log(`Created ${output}. Run pnpm dev there to open view.json.`);
}

try {
  createApp(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
