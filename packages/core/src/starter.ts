import type { Catalog, ComponentContract, PropContract } from "./catalog";
import { layoutContracts, layoutGuidance } from "./layout";

const label = { type: "string", nonBlank: true, required: true } as const;
const text = { type: "string", required: true } as const;
const editable = { ...text, editable: true } as const;
const choices = { type: "array", items: { type: "string" }, required: true } as const;
const rows = { type: "array", items: { type: "object" }, required: true } as const;
const full = { preferredWidth: "full" } as const;

export const starterContracts = {
  ...layoutContracts,
  Table: {
    description: "Show records with named columns, in the requested order. Bind rows to host data or a query result.",
    props: { label, columns: choices, rows },
    constraints: [{ fields: "columns", records: "rows" }],
    layout: full,
  },
  BarChart: {
    description: "Compare numeric values across labeled categories using a shared zero baseline.",
    props: {
      label,
      unit: { type: "string" },
      rows: { ...rows, items: { type: "object", properties: { label: { type: "string" }, value: { type: "number" } } } },
    },
    layout: full,
  },
  Metric: {
    description: "Show one numeric summary. Add a unit when the value represents a measurement or currency.",
    props: { label, value: { type: "number", required: true }, unit: { type: "string" } },
  },
  Filter: {
    description: "Choose one option. Bind value to state. A query reading that state refreshes automatically. For action-driven results, wire change to a registered action.",
    props: { label, options: choices, value: editable },
    events: ["change"],
  },
  TextField: {
    description: "Edit text in a form. Bind value to state to retain the draft across revisions.",
    props: { label, value: editable },
  },
  Button: {
    description: "Dispatch a registered action on press. Place it next to the fields it uses.",
    props: { label, disabled: { type: "boolean" } },
    events: ["press"],
  },
} as const satisfies Record<string, ComponentContract>;

export function createStarterCatalog(host: Partial<Catalog> = {}): Catalog {
  return {
    ...host,
    editableViews: host.editableViews ?? true,
    components: { ...starterContracts, ...host.components },
    actions: host.actions ?? {},
    composition: host.composition ?? layoutGuidance,
  };
}
