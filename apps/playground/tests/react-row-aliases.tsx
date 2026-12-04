import { useState } from "react";
import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import type { UISpec } from "@unfol/runtime";

const separate = { value: 1 };
const initial = [{ id: 1, left: separate, right: { value: 1 } }];
const shared = { value: 1 };
const patched = [{ id: 1, left: shared, right: shared }];
const output = document.querySelector("output")!;
const Group = defineReactComponent({ acceptsChildren: true, render: ({ children }) => <section>{children}</section> });
const Button = defineReactComponent({ props: { text: { type: "string" } }, events: ["press"], render: ({ props, emit }) =>
  <button onClick={() => emit("press")}>{String(props.text)}</button> });
const components = { Group, Button };
const spec: UISpec = { schemaVersion: "1.2", root: {
  type: "Group",
  repeat: { from: "data.rows", key: "id", state: {}, template: {
    type: "Button", props: { text: "Save" },
    on: { press: { action: "save", args: { left: { from: "item.left" }, right: { from: "item.right" } } } },
  } },
} };
const actions = { save: (args: Record<string, unknown>) => {
  output.textContent = args.left === args.right ? "shared" : "separate";
} };

function App() {
  const [data, setData] = useState({ rows: initial });
  return <>
    <button id="patch" onClick={() => setData({ rows: patched })}>Patch</button>
    <UnfolView spec={spec} data={data} components={components} actions={actions} />
  </>;
}

createRoot(document.querySelector("main")!).render(<App />);
