import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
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
const results = join(root, "benchmark-results");

function timing(label: string, values: number[], limit: number, expected = samples) {
  if (values.length !== expected) throw new Error(`${label} expected ${expected} samples, got ${values.length}.`);
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
  return {
    label, samplesMs: values, medianMs: median, p95Ms: p95, budgetMs: limit,
    overBudget: values.filter(value => value > limit).length,
  };
}

function buildRuntime(directory: string) {
  const output = mkdtempSync(join(tmpdir(), "unfol-runtime-benchmark-"));
  try {
    execFileSync("pnpm", [
      "--filter", "@unfol/runtime", "exec", "tsdown", "src/index.ts",
      "--platform", "browser", "--format", "esm", "--minify", "--no-dts",
      "--deps.always-bundle", "@unfol/core", "--out-dir", output,
    ], { cwd: directory, stdio: "inherit" });
    return readFileSync(join(output, "index.js"));
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

async function benchmark(directory: string, name: "candidate" | "main") {
  const commit = existsSync(join(directory, ".git"))
    ? execFileSync("git", ["rev-parse", "HEAD"], { cwd: directory, encoding: "utf8" }).trim()
    : null;
  const bundle = buildRuntime(directory);
  const gzipBytes = gzipSync(bundle, { level: 9 }).length;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent("<main></main>");
    const timings: ReturnType<typeof timing>[] = [];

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
      timings.push(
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
    const { metrics: keyed, work, heap } = forms;
    timings.push(
      timing("Mount two keyed forms", keyed.mount, 200),
      timing("Edit one draft", keyed.edit, 4, samples * forms.editsPerCycle),
      timing("Patch one record", keyed.patch, 16),
      timing("Reverse the keyed list", keyed.reorder, 80, reorderSamples),
      timing("Save the edited row", keyed.save, 4),
      timing("Unmount two keyed forms", keyed.unmount, 60),
      ...forms.mountDrafts.map(({ count, nested, times }) =>
        timing(`Mount and restore ${count} ${nested ? "nested" : "top-level"} fields`, times, count === 1_000 ? 60 : 120)),
    );
    const metrics = [
      { label: "Minified runtime bundle with core (gzip bytes)", value: gzipBytes, budget: 20.5 * 1024 },
      { label: "JS heap added by two mounted forms after GC (bytes)", value: heap.mounted, budget: 40 * 1024 ** 2 },
      { label: "JS heap retained after teardown and GC (bytes)", value: heap.retained, budget: 2 * 1024 ** 2 },
      { label: "Max field updates per edit", value: work.edit, budget: 1 },
      { label: "Max field updates per patch", value: work.patch, budget: 1 },
      { label: "Max field updates per reorder", value: work.reorder, budget: 0 },
      { label: "Max field updates per save", value: work.save, budget: 0 },
    ];
    const violations: string[] = [];
    for (const { label, p95Ms, budgetMs } of timings) {
      if (!Number.isFinite(p95Ms) || p95Ms > budgetMs) {
        violations.push(`${label}: ${p95Ms.toFixed(3)} ms exceeds ${budgetMs} ms`);
      }
    }
    for (const { label, value, budget } of metrics) {
      if (!Number.isFinite(value) || value > budget) violations.push(`${label}: ${value} exceeds ${budget}`);
    }
    const result = {
      commit,
      environment: {
        chromium: browser.version(), node: process.version, platform: process.platform, arch: process.arch,
        cpu: cpus()[0]?.model, availableCPUs: availableParallelism(), memoryBytes: totalmem(),
      },
      settings: {
        warmups, samples, reorderSamples, updatesPerSample,
        rowsPerView: forms.rowsPerView, editsPerCycle: forms.editsPerCycle,
      },
      timings, metrics, violations,
    };
    writeFileSync(join(results, `${name}.json`), JSON.stringify(result, null, 2) + "\n");
    return result;
  } finally {
    await browser.close();
  }
}

mkdirSync(results, { recursive: true });
for (const file of ["candidate.json", "main.json"]) rmSync(join(results, file), { force: true });
const candidate = await benchmark(root, "candidate");
const main = process.env.BENCHMARK_MAIN
  ? await benchmark(resolve(root, process.env.BENCHMARK_MAIN), "main")
  : undefined;
const { environment: env, settings, violations } = candidate;
const report = [
  "### Unfol runtime benchmark",
  "",
  `Chromium ${env.chromium}, Node ${env.node}, ${env.platform}/${env.arch}, ${env.cpu ?? "unknown CPU"} (${env.availableCPUs} available CPUs).`,
  `Each scenario runs ${warmups} warmup cycles and ${samples} measured cycles. Only list reversal collects ${reorderSamples - samples} additional samples.`,
  `Flat updates average ${updatesPerSample} calls. Each measured keyed cycle contributes ${settings.editsPerCycle} individual draft edits.`,
  "",
  `Each keyed cycle mounts two independent ${settings.rowsPerView}-row forms, edits and patches one row, reorders the list, saves the moved row, and unmounts both views.`,
  "",
  ...(main ? [
    `Candidate \`${candidate.commit}\` compared with main \`${main.commit}\`.`,
    "Deltas subtract main from the candidate. CI enforces the candidate's absolute budgets.",
    "",
  ] : []),
  "| Operation | Samples | Median (ms) | p95 (ms) | p95 budget (ms) | Over budget |" + (main ? " Main p95 (ms) | Δ p95 (ms) |" : ""),
  "| --- | ---: | ---: | ---: | ---: | ---: |" + (main ? " ---: | ---: |" : ""),
  ...candidate.timings.map(({ label, samplesMs, medianMs, p95Ms, budgetMs, overBudget }, i) => {
    const row = `| ${label} | ${samplesMs.length} | ${medianMs.toFixed(3)} | ${p95Ms.toFixed(3)} | ${budgetMs} | ${overBudget} |`;
    if (!main) return row;
    const base = main.timings[i]!.p95Ms;
    return `${row} ${base.toFixed(3)} | ${(p95Ms - base).toFixed(3)} |`;
  }),
  "",
  "| Metric | Observed | Budget |" + (main ? " Main | Δ |" : ""),
  "| --- | ---: | ---: |" + (main ? " ---: | ---: |" : ""),
  ...candidate.metrics.map(({ label, value, budget }, i) => {
    const row = `| ${label} | ${value} | ${budget} |`;
    if (!main) return row;
    const base = main.metrics[i]!.value;
    return `${row} ${base} | ${value - base} |`;
  }),
  "",
  ...(main?.violations.length ? ["**Main exceeded these budgets**", ...main.violations.map(message => `- ${message}`), ""] : []),
  ...(violations.length ? ["**Runtime budgets exceeded**", ...violations.map(message => `- ${message}`), ""] : []),
].join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
if (violations.length) throw new Error(`Runtime budgets exceeded:\n${violations.join("\n")}`);
