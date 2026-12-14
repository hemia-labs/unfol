import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

import { benchmarkKeyedForms } from "./keyed-forms.ts";

const flatBudgets = [
  { nodes: 100, mount: 4, update: 1 },
  { nodes: 1_000, mount: 24, update: 4 },
];
const warmups = 5;
const samples = 30;
const reorderSamples = 100;
const updatesPerSample = 11;
const root = fileURLToPath(new URL("../", import.meta.url));
const output = mkdtempSync(join(tmpdir(), "unfol-runtime-benchmark-"));

const violations: string[] = [];

function budget(label: string, value: number, limit: number, unit: string) {
  const format = (amount: number) => unit === "ms" ? amount.toFixed(3) : String(amount);
  if (!Number.isFinite(value) || value > limit) {
    violations.push(`${label}: ${format(value)} ${unit} exceeds ${limit} ${unit}`);
  }
  return `${format(value)} | ${limit}`;
}

function timing(label: string, values: number[], limit: number, expected = samples) {
  if (values.length !== expected) throw new Error(`${label} expected ${expected} samples, got ${values.length}.`);
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
  return `| ${label} | ${values.length} | ${median.toFixed(3)} | ${budget(label, p95, limit, "ms")} |`;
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

    for (const limits of flatBudgets) {
      const { nodes } = limits;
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
      rows.push(
        timing(`Mount ${nodes} flat nodes`, result.mount, limits.mount),
        timing(`Update ${nodes} flat nodes`, result.update, limits.update),
      );
    }

    const cdp = await page.context().newCDPSession(page);
    async function heapBytes() {
      await cdp.send("HeapProfiler.collectGarbage");
      return (await cdp.send("Runtime.getHeapUsage")).usedSize;
    }
    await page.exposeFunction("benchmarkHeapBytes", heapBytes);
    const forms = await page.evaluate(benchmarkKeyedForms, { source: bundle.toString("utf8"), warmups, samples, reorderSamples });
    const { metrics, work, heap } = forms;
    const report = [
      "### Unfol runtime benchmark",
      "",
      `Chromium ${browser.version()}, Node ${process.version}, ${process.platform}/${process.arch}, ${cpus()[0]?.model ?? "unknown CPU"} (${availableParallelism()} available CPUs).`,
      `Each scenario runs ${warmups} warmup cycles and ${samples} measured cycles. Only list reversal collects ${reorderSamples - samples} additional samples.`,
      `Flat updates average ${updatesPerSample} calls. Each measured keyed cycle contributes ${forms.editsPerCycle} individual draft edits.`,
      "",
      `Each keyed cycle mounts two independent ${forms.rowsPerView}-row forms, edits and patches one row, reorders the list, saves the moved row, and unmounts both views.`,
      "",
      "| Operation | Samples | Median (ms) | p95 (ms) | p95 budget (ms) |",
      "| --- | ---: | ---: | ---: | ---: |",
      ...rows,
      timing("Mount two keyed forms", metrics.mount, 200),
      timing("Edit one draft", metrics.edit, 4, samples * forms.editsPerCycle),
      timing("Patch one record", metrics.patch, 16),
      timing("Reverse the keyed list", metrics.reorder, 80, reorderSamples),
      timing("Save the edited row", metrics.save, 4),
      timing("Unmount two keyed forms", metrics.unmount, 60),
      ...forms.mountDrafts.map(({ count, nested, times }) =>
        timing(`Mount and restore ${count} ${nested ? "nested" : "top-level"} fields`, times, count === 1_000 ? 60 : 120)),
      "",
      "| Metric | Observed | Budget |",
      "| --- | ---: | ---: |",
      `| Minified runtime bundle with core (gzip bytes) | ${budget("Runtime gzip", gzipBytes, 20.5 * 1024, "bytes")} |`,
      `| JS heap added by two mounted forms after GC (bytes) | ${budget("Mounted JS heap", heap.mounted, 40 * 1024 ** 2, "bytes")} |`,
      `| JS heap retained after teardown and GC (bytes) | ${budget("Retained JS heap", heap.retained, 2 * 1024 ** 2, "bytes")} |`,
      `| Max field updates per edit | ${budget("Edit field updates", work.edit, 1, "updates")} |`,
      `| Max field updates per patch | ${budget("Patch field updates", work.patch, 1, "updates")} |`,
      `| Max field updates per reorder | ${budget("Reorder field updates", work.reorder, 0, "updates")} |`,
      `| Max field updates per save | ${budget("Save field updates", work.save, 0, "updates")} |`,
      "",
      ...(violations.length ? ["**Runtime budgets exceeded**", ...violations.map(message => `- ${message}`), ""] : []),
    ].join("\n");
    console.log(report);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
    if (violations.length) throw new Error(`Runtime budgets exceeded:\n${violations.join("\n")}`);
  } finally {
    await browser.close();
  }
} finally {
  rmSync(output, { recursive: true, force: true });
}
