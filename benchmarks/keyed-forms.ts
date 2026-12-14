/** Runs inside Chromium. Count component updates as well as elapsed time. */
export async function benchmarkKeyedForms({ source, samples, reorderSamples, warmups }: {
  source: string; samples: number; reorderSamples: number; warmups: number;
}) {
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    const { createUnfol } = await import(url) as typeof import("../packages/runtime/src/index.ts");
    const heapBytes = (globalThis as typeof globalThis & { benchmarkHeapBytes(): Promise<number> }).benchmarkHeapBytes;
    const rowsPerView = 1_000;
    const target = rowsPerView / 2;
    const editsPerCycle = 20;
    let fieldMounts = 0;
    let updates = 0;
    const receipts: Record<string, unknown>[] = [];
    const runtime = createUnfol({ components: {
      Form: { acceptsChildren: true, mount: () => ({ element: document.createElement("form") }) },
      Row: { acceptsChildren: true, mount: () => ({ element: document.createElement("div") }) },
      Input: { props: { label: { type: "string" }, value: { type: "string", editable: true } }, mount({ props, writeBinding }) {
        fieldMounts++;
        const element = document.createElement("input");
        element.setAttribute("aria-label", String(props.label));
        element.value = String(props.value);
        element.oninput = () => writeBinding("value", element.value);
        return { element, update(next) {
          updates++;
          element.setAttribute("aria-label", String(next.label));
          element.value = String(next.value);
        } };
      } },
      Save: { events: ["press"], mount({ emit }) {
        const element = document.createElement("button");
        element.type = "button";
        element.textContent = "Save";
        element.onclick = () => emit("press");
        return { element };
      } },
    }, actions: { save(args) { receipts.push(args); } } });
    const spec = { schemaVersion: "1.2", root: {
      type: "Form",
      repeat: { from: "data.rows", key: "id", state: { draft: "" }, template: { type: "Row", children: [
        { type: "Input", bind: { label: "item.label", value: "state.draft" } },
        { type: "Save", on: { press: { action: "save", args: { id: { from: "item.id" }, draft: { from: "state.draft" } } } } },
      ] } },
    } };
    const rows = Array.from({ length: rowsPerView }, (_, id) => ({ id, label: String(id) }));
    const changed = rows.map(row => row.id === target ? { ...row, label: "changed" } : row);
    const reordered = [...changed].reverse();
    const first = document.body.appendChild(document.createElement("main"));
    const second = document.body.appendChild(document.createElement("main"));
    const metrics = {
      mount: [] as number[], edit: [] as number[], patch: [] as number[],
      reorder: [] as number[], save: [] as number[], unmount: [] as number[],
    };
    const work = { edit: 0, patch: 0, reorder: 0, save: 0 };

    function measure(operation: keyof typeof work, run: () => void, record: boolean) {
      const before = updates;
      const start = performance.now();
      run();
      const elapsed = performance.now() - start;
      const count = updates - before;
      work[operation] = Math.max(work[operation], count);
      if (record) metrics[operation].push(elapsed);
    }

    async function cycle(mode: "none" | "all" | "reorder", captureMountedHeap?: () => Promise<void>) {
      const record = mode === "all";
      receipts.length = 0;
      fieldMounts = 0;
      const mountStart = performance.now();
      const view = runtime.mount(first, spec, { data: { rows } });
      const other = runtime.mount(second, spec, { data: { rows } });
      const mountMs = performance.now() - mountStart;
      let unmountMs: number;
      try {
        if (fieldMounts !== 2 * rowsPerView) throw new Error("Expected both views to mount every field.");
        if (captureMountedHeap) await captureMountedHeap();
        const input = first.querySelectorAll("input")[target]!;
        const otherInput = second.querySelectorAll("input")[target]!;
        if (input.value !== "" || otherInput.value !== "") throw new Error("A new mount restored an old draft.");
        input.focus({ preventScroll: true });
        for (let edit = 0; edit < editsPerCycle; edit++) {
          measure("edit", () => {
            input.value = String(edit);
            input.dispatchEvent(new InputEvent("input", { bubbles: true }));
          }, record);
        }
        measure("patch", () => view.updateData({ rows: changed }), record);
        if (input.getAttribute("aria-label") !== "changed" || otherInput.getAttribute("aria-label") !== String(target)) {
          throw new Error("Patching one record did not stay in its view.");
        }
        measure("reorder", () => view.updateData({ rows: reordered }), mode !== "none");
        const movedInputs = first.querySelectorAll("input");
        const draft = String(editsPerCycle - 1);
        if (movedInputs[rowsPerView - 1 - target] !== input || movedInputs[0]!.getAttribute("aria-label") !== String(rowsPerView - 1) ||
            document.activeElement !== input || input.value !== draft || fieldMounts !== 2 * rowsPerView || otherInput.value !== "") {
          throw new Error("Reordering lost a keyed field, focus, or draft isolation.");
        }
        if (receipts.at(0)) throw new Error("An action ran before saving.");
        const save = input.parentElement!.querySelector("button")!;
        measure("save", () => save.click(), record);
        if (receipts.length !== 1 || receipts[0]?.id !== target || receipts[0]?.draft !== draft) {
          throw new Error("Expected exactly one save for the edited record.");
        }
      } finally {
        const start = performance.now();
        view.unmount();
        other.unmount();
        unmountMs = performance.now() - start;
        if (first.childElementCount || second.childElementCount || view.active || other.active) {
          throw new Error("Unmount left a form view active.");
        }
      }
      if (record) {
        metrics.mount.push(mountMs);
        metrics.unmount.push(unmountMs);
      }
    }

    for (let i = 0; i < warmups; i++) await cycle("none");
    const before = await heapBytes();
    let mounted = 0;
    await cycle("none", async () => { mounted = (await heapBytes()) - before; });
    for (let i = 0; i < samples; i++) await cycle("all");
    const retained = (await heapBytes()) - before;
    // Keep the heap measurement at the original cycle count.
    for (let i = samples; i < reorderSamples; i++) await cycle("reorder");
    first.remove();
    second.remove();
    const restore = createUnfol({ components: {
      Group: { acceptsChildren: true, mount: () => ({ element: document.createElement("section") }) },
      Input: { props: { value: { type: "string", editable: true } }, mount({ props, writeBinding }) {
        const element = document.createElement("input");
        element.value = String(props.value);
        writeBinding("value", "restored");
        return { element, update(next) { element.value = String(next.value); } };
      } },
    } });
    const mountDrafts: { count: number; nested: boolean; times: number[] }[] = [];
    for (const count of [1000, 2000]) for (const nested of [false, true]) {
      const keys = Array.from({ length: count }, (_, i) => `field${i}`);
      const defaults = Object.fromEntries(keys.map(key => [key, ""]));
      const prefix = nested ? "state.form." : "state.";
      const form = { schemaVersion: "1.2", state: nested ? { form: defaults } : defaults,
        root: { type: "Group", children: keys.map(key => ({ type: "Input", bind: { value: prefix + key } })) } };
      const times: number[] = [];
      const container = document.createElement("main");
      for (let i = 0; i < warmups + samples; i++) {
        const start = performance.now();
        const view = restore.mount(container, form);
        const elapsed = performance.now() - start;
        const inputs = container.querySelectorAll("input");
        if (inputs.length !== count || [...inputs].some(field => field.value !== "restored")) throw new Error("Stale draft after mount.");
        view.unmount();
        if (container.childElementCount) throw new Error("Unmount left restored fields behind.");
        if (i >= warmups) times.push(elapsed);
      }
      mountDrafts.push({ count, nested, times });
    }
    return { rowsPerView, editsPerCycle, metrics, work, heap: { mounted, retained }, mountDrafts };
  } finally { URL.revokeObjectURL(url); }
}
