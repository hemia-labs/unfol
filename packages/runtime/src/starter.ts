import { fieldValue, starterContracts } from "@unfol/core";
import { defineComponent, type ComponentDefinition } from "./index";
import { createLayoutComponents, type LayoutOptions } from "./layout";

export { createStarterCatalog, starterContracts } from "@unfol/core";

type Values = Record<string, unknown>;

function display(value: unknown): string {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (value == null) return "—";
  try { return JSON.stringify(value) ?? "—"; }
  catch { return "—"; }
}

const Table = defineComponent({
  ...starterContracts.Table,
  mount({ props }) {
    const element = document.createElement("div");
    const table = document.createElement("table");
    const empty = document.createElement("p");
    element.className = "unfol-table";
    element.tabIndex = 0;
    element.setAttribute("role", "region");
    empty.textContent = "No records";
    element.append(table, empty);
    function update({ label, columns, rows }: Values) {
      const fields = columns as string[];
      const entries = rows as Values[];
      table.setAttribute("aria-label", String(label));
      element.setAttribute("aria-label", `${label} table`);
      const head = document.createElement("thead");
      const header = head.insertRow();
      for (const name of fields) {
        const cell = document.createElement("th");
        cell.scope = "col";
        cell.textContent = name;
        header.append(cell);
      }
      const body = document.createElement("tbody");
      for (const entry of entries) {
        const row = body.insertRow();
        for (const name of fields) {
          const value = fieldValue(entry, [name]);
          const cell = row.insertCell();
          cell.textContent = display(value);
          if (typeof value === "number") cell.className = "unfol-number";
        }
      }
      table.replaceChildren(head, body);
      empty.hidden = entries.length > 0;
    }
    element.style.overflowX = "auto";
    update(props);
    return { element, update };
  },
});

const BarChart = defineComponent({
  ...starterContracts.BarChart,
  mount({ props }) {
    const element = document.createElement("figure");
    element.className = "unfol-chart";
    const caption = document.createElement("figcaption");
    const list = document.createElement("ul");
    const empty = document.createElement("p");
    empty.textContent = "No records";
    element.append(caption, list, empty);
    function update({ label, rows, unit }: Values) {
      const entries = rows as { label: string; value: number }[];
      caption.textContent = String(label);
      empty.hidden = entries.length > 0;
      let min = 0;
      let max = 0;
      for (const row of entries) {
        min = Math.min(min, row.value);
        max = Math.max(max, row.value);
      }
      // Scale first so a chart with both positive and negative extremes remains finite.
      const scale = Math.max(Math.abs(min), max, Number.MIN_VALUE);
      const span = max / scale - min / scale || 1;
      const zero = -min / scale / span * 100;
      const items = document.createDocumentFragment();
      for (const row of entries) {
        const item = document.createElement("li");
        const name = document.createElement("span");
        const value = document.createElement("span");
        const track = document.createElement("div");
        const bar = document.createElement("div");
        name.textContent = row.label;
        value.textContent = `${row.value}${unit ? ` ${unit}` : ""}`;
        value.className = "unfol-number";
        track.className = "unfol-chart-track";
        track.setAttribute("aria-hidden", "true");
        const end = (row.value / scale - min / scale) / span * 100;
        Object.assign(track.style, { position: "relative", height: "0.5rem" });
        Object.assign(bar.style, {
          position: "absolute", height: "100%", background: "currentColor",
          insetInlineStart: `${Math.min(end, zero)}%`, width: `${Math.abs(end - zero)}%`,
        });
        track.append(bar);
        item.append(name, value, track);
        items.append(item);
      }
      list.replaceChildren(items);
    }
    update(props);
    return { element, update };
  },
});

const Metric = defineComponent({
  ...starterContracts.Metric,
  mount({ props }) {
    const element = document.createElement("dl");
    const term = document.createElement("dt");
    const value = document.createElement("dd");
    element.className = "unfol-metric";
    value.className = "unfol-number";
    element.append(term, value);
    function update(next: Values) {
      term.textContent = String(next.label);
      value.textContent = `${next.value}${next.unit ? ` ${next.unit}` : ""}`;
    }
    update(props);
    return { element, update };
  },
});

const TextField = defineComponent({
  ...starterContracts.TextField,
  mount({ props, writeBinding }) {
    const element = document.createElement("label");
    const text = document.createElement("span");
    const input = document.createElement("input");
    element.className = "unfol-field";
    element.append(text, input);
    input.addEventListener("input", () => writeBinding("value", input.value));
    function update(next: Values) {
      text.textContent = String(next.label);
      if (input.value !== next.value) input.value = String(next.value);
    }
    update(props);
    return { element, update };
  },
});

const Filter = defineComponent({
  ...starterContracts.Filter,
  events: ["change"],
  mount({ props, emit, writeBinding }) {
    const element = document.createElement("label");
    const text = document.createElement("span");
    const select = document.createElement("select");
    element.className = "unfol-field";
    element.append(text, select);
    select.addEventListener("change", () => {
      writeBinding("value", select.value);
      emit("change");
    });
    function update(next: Values) {
      text.textContent = String(next.label);
      const options = next.options as string[];
      if (options.length !== select.options.length || options.some((option, i) => option !== select.options[i]?.value)) {
        select.replaceChildren(...options.map(option => new Option(option, option)));
      }
      select.value = String(next.value);
    }
    update(props);
    return { element, update };
  },
});

const Button = defineComponent({
  ...starterContracts.Button,
  events: ["press"],
  mount({ props, emit }) {
    const element = document.createElement("button");
    element.type = "button";
    element.addEventListener("click", () => emit("press"));
    function update(next: Values) {
      element.textContent = String(next.label);
      element.disabled = next.disabled === true;
    }
    update(props);
    return { element, update };
  },
});

export function createStarterComponents(options?: LayoutOptions): Record<keyof typeof starterContracts, ComponentDefinition> {
  return { ...createLayoutComponents(options), Table, BarChart, Metric, Filter, TextField, Button };
}
