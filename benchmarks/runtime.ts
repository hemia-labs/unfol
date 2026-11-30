import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

const sizes = [100, 1_000];
const warmups = 5;
const samples = 30;
const updatesPerSample = 11;
const root = fileURLToPath(new URL("../", import.meta.url));
const output = mkdtempSync(join(tmpdir(), "unfol-runtime-benchmark-"));

function timings(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
  return [median, p95].map((value) => value.toFixed(3)).join(" | ");
}

try {
  execFileSync("pnpm", [
    "--filter", "@unfol/runtime", "exec", "tsdown", "src/index.ts",
    "--platform", "browser", "--format", "esm", "--minify", "--no-dts",
    "--deps.always-bundle", "@unfol/core", "--out-dir", output,
  ], { cwd: root, stdio: "inherit" });
  const bundle = readFileSync(join(output, "index.js"));
  const gzipBytes = gzipSync(bundle, { level: 9 }).length;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent("<main></main>");
    const rows: string[] = [];

    for (const nodes of sizes) {
      const result = await page.evaluate(async ({ source, nodes, warmups, samples, updatesPerSample }) => {
        const moduleUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        try {
          const { createUnfol, defineComponent } =
            await import(moduleUrl) as typeof import("../packages/runtime/src/index.ts");
          const container = document.querySelector("main")!;
          const runtime = createUnfol({ components: {
            Stack: defineComponent({ acceptsChildren: true, mount: () => ({ element: document.createElement("section") }) }),
            Label: defineComponent({
              props: { text: { type: "string" } },
              mount({ props }) {
                const element = document.createElement("span");
                element.textContent = String(props.text);
                return { element, update(next) { element.textContent = String(next.text); } };
              },
            }),
          } });
          const spec = { schemaVersion: "1.0", root: {
            type: "Stack",
            children: Array.from({ length: nodes - 1 }, () => ({ type: "Label", bind: { text: "data.label" } })),
          } };
          const initial = { label: "initial" };
          const changed = { label: "updated" };
          const mount: number[] = [];
          const update: number[] = [];

          function checkTree(expected: string) {
            const rendered = container.querySelectorAll("span");
            if (container.childElementCount !== 1 || rendered.length !== nodes - 1 ||
              [...rendered].some((element) => element.textContent !== expected)) {
              throw new Error(`Unexpected output for the ${nodes}-node view with text "${expected}".`);
            }
          }

          for (let sample = 0; sample < warmups + samples; sample++) {
            const mountStart = performance.now();
            const view = runtime.mount(container, spec, { data: initial });
            const mountMs = performance.now() - mountStart;
            checkTree(initial.label);

            const updateStart = performance.now();
            for (let index = 0; index < updatesPerSample; index++) {
              view.updateData(index % 2 === 0 ? changed : initial);
            }
            const updateMs = (performance.now() - updateStart) / updatesPerSample;
            checkTree(changed.label);
            view.unmount();
            if (container.childElementCount !== 0) throw new Error("Unmount left DOM nodes behind.");

            if (sample >= warmups) {
              mount.push(mountMs);
              update.push(updateMs);
            }
          }
          return { mount, update };
        } finally {
          URL.revokeObjectURL(moduleUrl);
        }
      }, { source: bundle.toString("utf8"), nodes, warmups, samples, updatesPerSample });
      rows.push(`| ${nodes} | ${timings(result.mount)} | ${timings(result.update)} |`);
    }

    const report = [
      "### Unfol runtime benchmark",
      "",
      `Minified browser bundle with core and validation dependencies — **${gzipBytes} bytes gzip** (${bundle.length} bytes uncompressed).`,
      "",
      `Chromium ${browser.version()} on ${process.platform}/${process.arch}. ${warmups} warmups and ${samples} samples per size. Update timings are per call, averaged over batches of ${updatesPerSample}.`,
      "",
      "| Nodes | Mount median (ms) | Mount p95 (ms) | Update median (ms) | Update p95 (ms) |",
      "| ---: | ---: | ---: | ---: | ---: |",
      ...rows,
      "",
    ].join("\n");
    console.log(report);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
  } finally {
    await browser.close();
  }
} finally {
  rmSync(output, { recursive: true, force: true });
}
