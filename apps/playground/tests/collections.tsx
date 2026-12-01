import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import { createUnfol, defineComponent, type UISpec } from "@unfol/runtime";

// Browser conformance fixture. Both renderers receive this exact serialized spec.
const spec: UISpec = JSON.parse(JSON.stringify({
  schemaVersion: "1.1",
  root: { type: "Group", repeat: { from: "data.records", key: "code", state: { draft: "" }, template: {
    type: "Group", children: [
      { type: "Field", bind: { label: "data.name", value: "state.draft" } },
      { type: "Commit", on: { press: { action: "commit", args: { id: { from: "data.code" }, text: { from: "state.draft" } } } } },
    ],
  } } },
}));
const props = { label: { type: "string" }, value: { type: "string", editable: true } } as const;
const dom = createUnfol({ components: {
  Group: defineComponent({ acceptsChildren: true, mount: () => ({ element: document.createElement("div") }) }),
  Field: defineComponent({ props, mount({ props, writeBinding }) {
    const element = document.createElement("input");
    element.oninput = () => writeBinding("value", element.value);
    function update(next: Record<string, unknown>) {
      element.setAttribute("aria-label", String(next.label));
      element.value = String(next.value);
    }
    update(props);
    return { element, update };
  } }),
  Commit: defineComponent({ events: ["press"], mount({ emit }) {
    const element = document.createElement("button");
    element.textContent = "Save";
    element.onclick = () => emit("press");
    return { element };
  } }),
}, actions: { commit } });

const components = {
  Group: defineReactComponent({ acceptsChildren: true, render: ({ children }) => <div>{children}</div> }),
  Field: defineReactComponent({ props, render: ({ props, writeBinding }) =>
    <input aria-label={String(props.label)} value={String(props.value)} onChange={event => writeBinding("value", event.target.value)} /> }),
  Commit: defineReactComponent({ events: ["press"], render: ({ emit }) => <button onClick={() => emit("press")}>Save</button> }),
};
const host = document.createElement("main");
const target = document.createElement("section");
const receipt = document.createElement("output");
const reverse = document.createElement("button");
reverse.textContent = "Reverse";
host.append(reverse, target, receipt);
document.body.replaceChildren(host);
function commit(args: Record<string, unknown>) { receipt.textContent = JSON.stringify(args); }
let records = [{ code: 1, name: "First" }, { code: 2, name: "Second" }];
if (location.search === "?native") {
  const view = dom.mount(target, spec, { data: { records } });
  reverse.onclick = () => view.updateData({ records: records = [...records].reverse() });
} else {
  const root = createRoot(target);
  const render = () => root.render(<UnfolView spec={spec} components={components} actions={{ commit }} data={{ records }} />);
  reverse.onclick = () => { records = [...records].reverse(); render(); };
  render();
}
