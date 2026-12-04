import { useState } from "react";
import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import type { UISpec } from "@unfol/runtime";

const rows = [
  { id: "A", children: [{ id: "A1" }] },
  { id: "B", children: [{ id: "B1" }] },
];
let finishA!: (mode: "success" | "error") => void;
const errorOutput = document.querySelector<HTMLOutputElement>("#error")!;

const Group = defineReactComponent({ acceptsChildren: true, render: ({ children }) => <section>{children}</section> });
const Button = defineReactComponent({
  props: { id: { type: "string" } }, events: ["press"],
  render: ({ props, emit }) => <button onClick={() => emit("press")}>{`Save ${props.id}`}</button>,
});
const Status = defineReactComponent({
  props: { id: { type: "string" }, text: { type: "string" } },
  render: ({ props }) => <output role="status" aria-label={`Status ${props.id}`}>{String(props.text)}</output>,
});
const components = { Group, Button, Status };
const spec: UISpec = { schemaVersion: "1.2", root: {
  type: "Group",
  repeat: { from: "data.rows", key: "id", state: { saving: "idle" }, template: {
    type: "Group", children: [{
      type: "Group",
      repeat: { from: "item.children", key: "id", state: { saving: "idle" }, template: {
        type: "Group", children: [
          { type: "Button", bind: { id: "item.id" }, on: { press: { action: "save", status: "saving", args: { id: { from: "item.id" } } } } },
          { type: "Status", bind: { id: "item.id", text: "state.saving" } },
        ],
      } },
    }],
  } },
} };
const actions = { save: async ({ id }: Record<string, unknown>) => {
  if (id === "A1") await new Promise<void>((resolve, reject) => {
    finishA = mode => mode === "success" ? resolve() : reject(new Error("A1 failed"));
  });
} };
const onError = (error: unknown) => { errorOutput.textContent = error instanceof Error ? error.message : String(error); };

function App() {
  const [data, setData] = useState({ rows });
  return <>
    <button id="patch" onClick={() => setData({ rows: rows.map(row => row.id === "B" ? { ...row, children: [{ ...row.children[0]!, label: "updated" }] } : row) })}>
      Update B
    </button>
    <UnfolView spec={spec} data={data} components={components} actions={actions} onError={onError} />
  </>;
}

declare global { interface Window { finishNestedRowA(mode: "success" | "error"): void } }
window.finishNestedRowA = mode => finishA(mode);
createRoot(document.querySelector("main")!).render(<App />);
