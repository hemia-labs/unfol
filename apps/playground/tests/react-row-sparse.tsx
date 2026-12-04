import { useState } from "react";
import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import type { ActionContext, UISpec } from "@unfol/runtime";

const hole = new Array(1);
const explicit = [undefined];
const output = document.querySelector("output")!;
let calls = 0;
const Group = defineReactComponent({ acceptsChildren: true, render: ({ children }) => <section>{children}</section> });
const Button = defineReactComponent({ props: { text: { type: "string" } }, events: ["press"], render: ({ props, emit }) =>
  <button onClick={() => emit("press")}>{String(props.text)}</button> });
const Status = defineReactComponent({ props: { text: { type: "string" } }, render: ({ props }) =>
  <output role="status">{String(props.text)}</output> });
const components = { Group, Button, Status };
const spec: UISpec = { schemaVersion: "1.2", root: {
  type: "Group",
  repeat: { from: "data.rows", key: "id", state: { saving: "idle" }, template: {
    type: "Group", children: [
      { type: "Button", props: { text: "Save" }, on: { press: {
        action: "save", status: "saving", args: { values: { from: "item.values" } },
      } } },
      { type: "Status", bind: { text: "state.saving" } },
    ],
  } },
} };
const actions = { save: (args: Record<string, unknown>, _context?: ActionContext) => {
  calls++;
  const values = args.values as unknown[];
  output.textContent = `${Object.hasOwn(values, 0) ? "explicit" : "hole"}:${calls}`;
} };

function App() {
  const [data, setData] = useState({ rows: [{ id: 1, values: hole }] });
  return <>
    <button id="patch" onClick={() => setData({ rows: [{ id: 1, values: explicit }] })}>Patch</button>
    <UnfolView spec={spec} data={data} components={components} actions={actions} />
  </>;
}

createRoot(document.querySelector("main")!).render(<App />);
