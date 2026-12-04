import { useState } from "react";
import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import type { UISpec } from "@unfol/runtime";

const rows = [{ id: "A" }, { id: "B" }];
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
    type: "Group", children: [
      { type: "Button", bind: { id: "item.id" }, on: { press: { action: "save", status: "saving", args: { id: { from: "item.id" } } } } },
      { type: "Status", bind: { id: "item.id", text: "state.saving" } },
    ],
  } },
} };
const actions = { save: async ({ id }: Record<string, unknown>) => {
  if (id === "A") await new Promise<void>((resolve, reject) => {
    finishA = mode => mode === "success" ? resolve() : reject(new Error("A failed"));
  });
} };
const onError = (error: unknown) => { errorOutput.textContent = error instanceof Error ? error.message : String(error); };

function App() {
  const [data, setData] = useState({ rows });
  return <>
    <UnfolView spec={spec} data={data} components={components} actions={actions} onError={onError} />
    <button id="update" onClick={() => setData({ rows: rows.map(row => row.id === "B" ? { ...row, label: "updated" } : row) })}>
      Update B
    </button>
  </>;
}

declare global { interface Window { finishRowA(mode: "success" | "error"): void } }
window.finishRowA = mode => finishA(mode);
createRoot(document.querySelector("main")!).render(<App />);
