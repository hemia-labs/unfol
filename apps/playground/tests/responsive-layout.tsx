import { createGenerator, type Catalog } from "@unfol/generator";
import { UnfolView, type ReactComponentDefinition } from "@unfol/react";
import { createReactLayoutComponents } from "@unfol/react/layout";
import { createUnfol, type ComponentDefinition, type UINode, type UISpec } from "@unfol/runtime";
import { createLayoutComponents, inspectLayout, layoutContracts, layoutGuidance } from "@unfol/runtime/layout";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

const mode = new URLSearchParams(location.search);
const target = document.querySelector<HTMLElement>("#view")!;
const fieldNames = { alpha: "Alpha", beta: "Beta", gamma: "Gamma" };
type Field = keyof typeof fieldNames;
const fields = Object.keys(fieldNames) as Field[];
const data = {
  rows: [
    { name: "Reading 1", alpha: 14, beta: 28, gamma: 7 },
    { name: "Reading 2", alpha: 16, beta: 32, gamma: 8 },
  ],
};
const dataShape = {
  rows: { type: "array", items: { type: "object", properties: {
    name: { type: "string" }, alpha: { type: "number" }, beta: { type: "number" }, gamma: { type: "number" },
  } } },
} as const;
const fieldList = { type: "array", items: { type: "string" }, required: true } as const;
const catalog = {
  components: {
    ...layoutContracts,
    Picker: { props: { fields: { ...fieldList, editable: true } } },
    Summary: { props: { label: { type: "string", required: true } }, layout: { preferredWidth: "compact" } },
    Comparison: {
      props: { fields: fieldList, rows: { type: "array", items: { type: "object" }, required: true } },
      constraints: [{ fields: "fields", records: "rows" }],
      layout: { preferredWidth: "full", variants: { compact: "Narrow containers use tighter table padding." } },
    },
  },
  actions: {},
  composition: layoutGuidance,
} as const satisfies Catalog;

const picker: UINode = { type: "Picker", id: "picker", bind: { fields: "state.fields" } };
const metrics: UINode[] = ["Readings · 2", "Available fields · 3"].map((label, index) => ({
  type: "Summary", id: `summary-${index}`, props: { label },
}));
const comparison: UINode = { type: "Comparison", id: "comparison", bind: { fields: "state.fields", rows: "data.rows" } };
const spec: UISpec = {
  schemaVersion: "1.2", id: "observations", state: { fields: ["alpha", "beta"] },
  root: { type: "Section", id: "observations-section", props: { title: "Compare observations" }, children: [
    picker, { type: "Grid", id: "summary", children: metrics }, comparison,
  ] },
};

function selected(value: unknown) {
  return fields.filter(field => (value as string[]).includes(field));
}

function toggle(current: Field[], field: Field, checked: boolean) {
  return checked ? [...current, field] : current.filter(value => value !== field);
}

const domComponents = {
  ...createLayoutComponents(),
  Picker: {
    ...catalog.components.Picker,
    mount({ props, writeBinding }) {
      const element = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = "Fields";
      element.append(legend);
      let value = selected(props.fields);
      const controls = fields.map(field => {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.addEventListener("change", () => writeBinding("fields", toggle(value, field, input.checked)));
        label.append(input, fieldNames[field]);
        element.append(label);
        return input;
      });
      function update(next: Record<string, unknown>) {
        value = selected(next.fields);
        controls.forEach((input, index) => { input.checked = value.includes(fields[index]!); });
      }
      update(props);
      return { element, update };
    },
  },
  Summary: {
    ...catalog.components.Summary,
    mount({ props }) {
      const element = document.createElement("div");
      element.className = "summary";
      element.textContent = String(props.label);
      return { element };
    },
  },
  Comparison: {
    ...catalog.components.Comparison,
    mount({ props }) {
      const element = document.createElement("section");
      element.className = "comparison";
      const table = document.createElement("table");
      table.createCaption().textContent = "Observations";
      const head = table.createTHead();
      const body = table.createTBody();
      element.append(table);
      function update(next: Record<string, unknown>) {
        const columns = selected(next.fields);
        head.replaceChildren();
        body.replaceChildren();
        const header = head.insertRow();
        for (const text of ["Reading", ...columns.map(field => fieldNames[field])]) {
          const cell = document.createElement("th");
          cell.scope = "col";
          cell.textContent = text;
          header.append(cell);
        }
        for (const row of next.rows as typeof data.rows) {
          const rendered = body.insertRow();
          const name = document.createElement("th");
          name.scope = "row";
          name.textContent = row.name;
          rendered.append(name);
          for (const field of columns) rendered.insertCell().textContent = String(row[field]);
        }
      }
      update(props);
      return { element, update };
    },
  },
} satisfies Record<string, ComponentDefinition>;

const reactComponents = {
  ...createReactLayoutComponents(),
  Picker: {
    ...catalog.components.Picker,
    render({ props, writeBinding }) {
      const value = selected(props.fields);
      return <fieldset><legend>Fields</legend>{fields.map(field =>
        <label key={field}>
          <input type="checkbox" checked={value.includes(field)}
            onChange={event => writeBinding("fields", toggle(value, field, event.target.checked))} />
          {fieldNames[field]}
        </label>,
      )}</fieldset>;
    },
  },
  Summary: { ...catalog.components.Summary, render: ({ props }) => <div className="summary">{String(props.label)}</div> },
  Comparison: {
    ...catalog.components.Comparison,
    render({ props }) {
      const columns = selected(props.fields);
      return <section className="comparison"><table>
        <caption>Observations</caption>
        <thead><tr><th scope="col">Reading</th>{columns.map(field => <th scope="col" key={field}>{fieldNames[field]}</th>)}</tr></thead>
        <tbody>{(props.rows as typeof data.rows).map(row =>
          <tr key={row.name}>
            <th scope="row">{row.name}</th>{columns.map(field => <td key={field}>{row[field]}</td>)}
          </tr>,
        )}</tbody>
      </table></section>;
    },
  },
} satisfies Record<string, ReactComponentDefinition>;

function mount(proposal: UISpec) {
  if (mode.has("react")) {
    const root = createRoot(target);
    function update(next: UISpec) {
      flushSync(() => root.render(<UnfolView catalog={catalog} components={reactComponents} data={data} spec={next} />));
    }
    update(proposal);
    return { update, unmount: () => root.unmount() };
  }
  const view = createUnfol({ catalog, components: domComponents }).mount(target, proposal, { data });
  return { update: view.updateSpec, unmount: () => view.unmount() };
}

const draft: UISpec = mode.has("repair") ? { ...spec, root: {
  ...spec.root, children: [picker, { type: "Grid", id: "mixed", children: [...metrics, comparison] }],
} } : spec;
let completions = 0;
const report = document.querySelector("#generation")!;
const generate = createGenerator(async (_, repair) => {
  completions++;
  if (!repair) return draft;
  report.setAttribute("data-repair", JSON.stringify(repair.diagnostics));
  return spec;
}, {
  inspectLayout(proposal) {
    const { unmount } = mount(proposal);
    const element = target.querySelector<HTMLElement>(".comparison")!;
    try {
      return ["720px", "320px"].flatMap(inlineSize => {
        target.style.inlineSize = inlineSize;
        return inspectLayout(target, [{ nodeId: "comparison", element, minWidth: 480 }]);
      });
    } finally {
      target.style.removeProperty("inline-size");
      unmount();
    }
  },
});
const result = await generate({ prompt: "Compare the Alpha and Beta readings", schemaVersion: "1.2", catalog, dataShape });
if (!result.ok) throw new Error(result.message);
const { update } = mount(result.spec);
document.addEventListener("retitle", () => update({
  ...result.spec,
  root: { ...result.spec.root, props: { title: "Selected observations" } },
}));
report.textContent = String(completions);
