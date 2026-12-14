import { open, readFile, rename, rm } from "node:fs/promises";
import { completeWithProvider } from "./providers.mjs";
import { createGenerator } from "@unfol/generator";
import host from "./host.json" with { type: "json" };
import { catalog } from "./catalog.mjs";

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
  const compose = createGenerator((_request, _repair, context) => completeWithProvider(context));
  const result = await compose({ prompt, schemaVersion: "1.2", catalog, dataShape: host.dataShape });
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
