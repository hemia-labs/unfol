/** Runs inside Chromium. Count component updates as well as elapsed time. */
export async function benchmarkKeyedForms({ source, samples, warmups }: { source: string; samples: number; warmups: number }) {
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    const { createUnfol } = await import(url) as typeof import("../packages/runtime/src/index.ts");
    let updates = 0;
    const runtime = createUnfol({ components: {
      Group: { acceptsChildren: true, mount: () => ({ element: document.createElement("section") }) },
      Input: { props: { label: { type: "string" }, value: { type: "string", editable: true } }, mount({ props, writeBinding }) {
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
    } });
    const spec = { schemaVersion: "1.2", root: { type: "Group", repeat: { from: "data.rows", key: "id", state: { draft: "" },
      template: { type: "Input", bind: { label: "item.label", value: "state.draft" } },
    } } };
    const rows = Array.from({ length: 1000 }, (_, id) => ({ id, label: String(id) }));
    const changed = rows.map(row => row.id === 500 ? { ...row, label: "changed" } : row);
    const containers = Array.from({ length: 2 }, () => document.body.appendChild(document.createElement("main")));
    const views = containers.map(container => runtime.mount(container, spec, { data: { rows } }));
    const edit: number[] = [];
    const patch: number[] = [];
    const editsPerSample = 50;
    try {
      const input = containers[0]!.querySelectorAll("input")[500]!;
      input.focus();
      for (let i = 0; i < samples + warmups; i++) {
        updates = 0;
        const start = performance.now();
        for (let j = 0; j < editsPerSample; j++) {
          input.value = String(j);
          input.dispatchEvent(new Event("input"));
        }
        const edited = performance.now();
        views[0]!.updateData({ rows: i % 2 ? rows : changed });
        const end = performance.now();
        if (updates !== editsPerSample + 1 || document.activeElement !== input || input.value !== String(editsPerSample - 1)) {
          throw new Error("Expected one render per edit and per patched row.");
        }
        if (i >= warmups) { edit.push((edited - start) / editsPerSample); patch.push(end - edited); }
      }
      if (containers[1]!.querySelectorAll("input")[500]!.value !== "") throw new Error("A draft leaked across views.");
    } finally {
      for (const view of views) view.unmount();
      for (const container of containers) {
        if (container.childElementCount) throw new Error("Unmount left form nodes behind.");
        container.remove();
      }
    }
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
        if (i >= warmups) times.push(elapsed);
      }
      mountDrafts.push({ count, nested, times });
    }
    return { edit, patch, mountDrafts };
  } finally { URL.revokeObjectURL(url); }
}
