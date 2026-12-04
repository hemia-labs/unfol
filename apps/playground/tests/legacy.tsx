import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import { createUnfol, type UINode, type UISpec } from "@unfol/runtime";

class RecordHandle {
  #label: string;
  constructor(label: string) { this.#label = label; }
  label() { return this.#label; }
}

const params = new URLSearchParams(location.search);
const schemaVersion = params.get("version")!;
const button: UINode = { type: "Save", bind: { handle: "data.handle" }, on: { press: { action: "save",
  args: { selection: { from: "data.selection" }, handle: { from: "data.handle" } },
} } };
const spec: UISpec = { schemaVersion, root: schemaVersion === "1.0" ? button : {
  type: "Group", repeat: { from: "data.records", key: "id", template: button },
} };
const contract = { props: { handle: { type: "object" as const } }, events: ["press"] };
const handleLabel = (handle: unknown) => (handle as RecordHandle).label();
function data(label: string, selection: string | undefined) {
  const record = { id: 1, handle: new RecordHandle(label), selection };
  return schemaVersion === "1.0" ? record : { records: [record] };
}
const main = document.querySelector("main")!;
const actions = { save(args: Record<string, unknown>) {
  const selection = Object.hasOwn(args, "selection") ? String(args.selection) : "missing";
  document.querySelector("output")!.textContent = `${handleLabel(args.handle)} / ${selection}`;
} };
let update: (next: ReturnType<typeof data>) => void;
const initial = data("First", undefined);
if (params.has("native")) {
  const view = createUnfol({ actions, components: {
    Group: { acceptsChildren: true, mount: () => ({ element: document.createElement("section") }) },
    Save: { ...contract, mount({ props, emit }) {
      const element = document.createElement("button");
      element.textContent = handleLabel(props.handle);
      element.onclick = () => emit("press");
      return { element };
    } },
  } }).mount(main, spec, { data: initial });
  update = next => view.updateData(next);
} else {
  const root = createRoot(main);
  const components = {
    Group: defineReactComponent({ acceptsChildren: true, render: ({ children }) => <section>{children}</section> }),
    Save: defineReactComponent({ ...contract, render: ({ props, emit }) =>
      <button onClick={() => emit("press")}>{handleLabel(props.handle)}</button> }),
  };
  update = next => root.render(<UnfolView spec={spec} data={next} actions={actions} components={components} />);
  update(initial);
}
let refreshes = 0;
document.querySelector<HTMLButtonElement>("#refresh")!.onclick = () => {
  refreshes++;
  update(data(`Update ${refreshes}`, refreshes === 1 ? "selected" : undefined));
};
