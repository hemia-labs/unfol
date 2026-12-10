import { execFile } from "node:child_process";
import { mkdtemp, open, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGenerator } from "@unfol/generator";
import host from "./host.json" with { type: "json" };
import { catalog } from "./catalog.mjs";

async function complete(_request, _repair, context) {
  const cwd = await mkdtemp(join(tmpdir(), "unfol-agent-"));
  const output = join(cwd, "answer.json");
  try {
    const prompt = [
      "Compose the requested UI. Return only the JSON object. Do not use tools or write files.",
      context.prompt,
      JSON.stringify(context.schema),
    ].join("\n");
    await new Promise((resolve, reject) => {
      const proc = execFile("codex", [
        "exec", "--ephemeral", "--ignore-user-config", "--sandbox", "read-only",
        "--disable", "shell_tool", "-c", 'web_search="disabled"',
        "--skip-git-repo-check", "--output-last-message", output, "-",
      ], { cwd, timeout: 180_000 }, (error, _stdout, stderr) => {
        if (error?.code === "ENOENT") return reject(new Error("Install Codex CLI and run codex login to generate a view."));
        if (error) return reject(new Error(stderr.trim().slice(-1200) || error.message));
        resolve();
      });
      proc.stdin.on("error", error => { if (error.code !== "EPIPE") reject(error); });
      proc.stdin.end(prompt);
    });
    return await readFile(output, "utf8");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function currentView(file) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  }
}

async function generate(prompt) {
  if (!prompt.trim()) throw new Error('Usage: pnpm generate "Describe your interface"');
  const view = new URL("./view.json", import.meta.url);
  const original = await currentView(view);
  console.log("Generating view.json…");
  const result = await createGenerator(complete)({ prompt, schemaVersion: "1.2", catalog, dataShape: host.dataShape });
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);

  // Acquire the staging file exclusively so two CLI processes cannot commit over each other.
  const candidate = new URL("./.view.json.next", view);
  const file = await open(candidate, "wx").catch(error => {
    if (error.code === "EEXIST") throw new Error("Another generation is saving. If it was interrupted, remove .view.json.next and retry.");
    throw error;
  });
  try {
    await file.writeFile(JSON.stringify(result.spec, null, 2) + "\n");
    await file.close();
    if (await currentView(view) !== original) {
      throw new Error("view.json changed during generation. Kept your edit. Run generation again to replace it.");
    }
    await rename(candidate, view);
  } catch (error) {
    await file.close();
    await rm(candidate, { force: true });
    throw error;
  }
  console.log("Generated view.json");
}

generate(process.argv.slice(2).join(" ")).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
