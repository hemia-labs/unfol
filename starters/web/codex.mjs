import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * @param {{ prompt: string, schema: object }} contract
 * @param {AbortSignal} [signal]
 */
export async function completeWithCodex({ prompt, schema }, signal) {
  const cwd = await mkdtemp(join(tmpdir(), "unfol-agent-"));
  const output = join(cwd, "answer.json");
  try {
    const input = [
      "Return only the requested JSON object. Do not use tools or write files.",
      prompt,
      JSON.stringify(schema),
    ].join("\n");
    await new Promise((resolve, reject) => {
      const proc = execFile("codex", [
        "exec", "--ephemeral", "--ignore-user-config", "--sandbox", "read-only",
        "--disable", "shell_tool", "-c", 'web_search="disabled"',
        "--skip-git-repo-check", "--output-last-message", output, "-",
      ], { cwd, signal, timeout: 180_000 }, (error, _stdout, stderr) => {
        if (error?.code === "ENOENT") return reject(new Error("Install Codex CLI and run codex login to generate a view."));
        if (error) return reject(new Error(stderr.trim().slice(-1200) || error.message));
        resolve();
      });
      proc.stdin.on("error", error => { if (error.code !== "EPIPE") reject(error); });
      proc.stdin.end(input);
    });
    return await readFile(output, "utf8");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
