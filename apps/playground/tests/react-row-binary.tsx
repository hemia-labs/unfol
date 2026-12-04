import { useState } from "react";
import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import type { UISpec } from "@unfol/runtime";

function row(bytes: number[]) {
  const packet = new Uint8Array(bytes);
  return { id: 1, packet, reading: new DataView(packet.buffer, 1, 1) };
}
const initial = row([3, 17]);
const patched = row([6, 17]);
const output = document.querySelector("output")!;
const Group = defineReactComponent({ acceptsChildren: true, render: ({ children }) => <section>{children}</section> });
const Button = defineReactComponent({ props: { text: { type: "string" } }, events: ["press"], render: ({ props, emit }) =>
  <button onClick={() => emit("press")}>{String(props.text)}</button> });
const components = { Group, Button };
const spec: UISpec = { schemaVersion: "1.2", root: {
  type: "Group",
  repeat: { from: "data.rows", key: "id", state: {}, template: {
    type: "Button", props: { text: "Save" },
    on: { press: { action: "save", args: { packet: { from: "item.packet" }, reading: { from: "item.reading" } } } },
  } },
} };
const actions = { save: (args: Record<string, unknown>) => {
  const packet = args.packet as Uint8Array;
  const reading = args.reading as DataView;
  output.textContent = `${packet[0]}:${reading.buffer === packet.buffer}`;
} };

function App() {
  const [data, setData] = useState({ rows: [initial] });
  return <>
    <button id="patch" onClick={() => setData({ rows: [patched] })}>Patch</button>
    <UnfolView spec={spec} data={data} components={components} actions={actions} />
  </>;
}

createRoot(document.querySelector("main")!).render(<App />);
