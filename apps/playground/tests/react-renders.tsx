import { useState } from "react";
import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import type { UISpec } from "@unfol/runtime";

const rows = Array.from({ length: 1000 }, (_, id) => ({ id, label: `Row ${id}` }));
let renders = 0;
const Row = defineReactComponent({ props: { label: { type: "string" } }, render: ({ props }) => {
  renders++;
  return <span>{String(props.label)}</span>;
} });
const Group = defineReactComponent({ acceptsChildren: true, render: ({ children }) => <section>{children}</section> });
const components = { Group, Row };
const spec: UISpec = { schemaVersion: "1.2", root: {
  type: "Group",
  repeat: { from: "data.rows", key: "id", state: {}, template: { type: "Row", bind: { label: "item.label" } } },
} };

function App() {
  const [data, setData] = useState({ rows });
  return <>
    <button onClick={() => setData({ rows: rows.map(row => row.id === 500 ? { ...row, label: "changed" } : row) })}>
      Patch row
    </button>
    <UnfolView spec={spec} data={data} components={components} />
  </>;
}

declare global {
  interface Window { resetRenderCount(): void; renderCount(): number }
}
window.resetRenderCount = () => { renders = 0; };
window.renderCount = () => renders;
createRoot(document.querySelector("main")!).render(<App />);
