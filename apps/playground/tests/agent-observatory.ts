import { createStarterCatalog } from "@unfol/generator";
import { createUnfol, type UISpec } from "@unfol/runtime";
import { createStarterComponents } from "@unfol/runtime/starter";
import { startAgentWorkspace } from "../src/agent";

const catalog = createStarterCatalog({ components: { ObservatoryPanel: { acceptsChildren: true } } });
const runtime = createUnfol({
  catalog,
  components: {
    ...createStarterComponents(),
    ObservatoryPanel: {
      mount() {
        const element = document.createElement("section");
        element.setAttribute("aria-label", "Observation log");
        return { element };
      },
    },
  },
});

// Advance each frame from the browser test after it has inspected the preview.
function advance() {
  return new Promise<void>(resolve => window.addEventListener("advance-observation", () => resolve(), { once: true }));
}

startAgentWorkspace({
  catalog, runtime,
  dataCatalog: { queries: {
    "sky.targets": {
      description: "Objects visible from this observatory.", args: {}, output: "targets",
      result: { type: "array", items: { type: "object", properties: { name: { type: "string" } } } },
    },
    "sky.altitude": {
      description: "Current altitude in degrees.", args: {}, output: "altitude", result: { type: "number" },
    },
  } },
  queries: { "sky.targets": () => [{ name: "Vega" }], "sky.altitude": () => 62 },
  suggestEdit: async () => { throw new Error("Edits unavailable."); },
  async *complete(_request, _repair, context) {
    const targets = await context!.runQuery("sky.targets", {});
    const spec: UISpec = {
      id: "session", schemaVersion: "1.2", state: { note: "" },
      root: { id: "log", type: "Stack", children: [
        { id: "sky", type: "Table", props: { label: "Visible objects", columns: ["name"] }, bind: { rows: targets.binding } },
        { id: "layout", type: "Grid", children: [{ id: "panel", type: "ObservatoryPanel" }] },
        { id: "notes", type: "TextField", props: { label: "Observer notes" }, bind: { value: "state.note" } },
        { id: "list", type: "Stack", repeat: { from: targets.binding, key: "name", template: { id: "row", type: "Grid" } } },
      ] },
    };
    const first = advance();
    yield spec;
    await first;
    const altitude = await context!.runQuery("sky.altitude", {});
    spec.root.children!.push({ id: "reading", type: "Metric", props: { label: "Altitude", unit: "°" }, bind: { value: altitude.binding } });
    const second = advance();
    yield spec;
    await second;
  },
});
