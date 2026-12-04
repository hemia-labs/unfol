import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent } from "@unfol/react";
import { createUnfol, defineComponent, type ActionContext, type UISpec, type View } from "@unfol/runtime";

const params = new URLSearchParams(location.search);
const output = document.querySelector("output")!;
const main = document.querySelector("main")!;
const save = (args: Record<string, unknown>) => { output.textContent = JSON.stringify(args); };

function makeSpec(id: string): UISpec {
  return { schemaVersion: "1.2", id: "record-switch", state: { form: { id, draft: "" } }, root: {
    type: "Group",
    children: [
      { type: "Field", bind: { value: "state.form.draft" } },
      { type: "Button", props: { text: "Save" }, on: { press: {
        action: "save", args: { id: { from: "data.order.id" }, draft: { from: "state.form.draft" } },
      } } },
    ],
  } };
}

const domComponents = {
  Group: defineComponent({ acceptsChildren: true, mount: () => ({ element: document.createElement("section") }) }),
  Field: defineComponent({ props: { value: { type: "string", editable: true } }, mount({ props, writeBinding }) {
    const input = document.createElement("input");
    input.value = String(props.value);
    input.oninput = () => writeBinding("value", input.value);
    return { element: input, update(next) { if (input.value !== next.value) input.value = String(next.value); } };
  } }),
  Button: defineComponent({ props: { text: { type: "string" } }, events: ["press"], mount({ props, emit }) {
    const element = document.createElement("button");
    element.textContent = String(props.text);
    element.onclick = () => emit("press");
    return { element };
  } }),
};

const reactComponents = {
  Group: defineReactComponent({ acceptsChildren: true, render: ({ children }) => <section>{children}</section> }),
  Field: defineReactComponent({ props: { value: { type: "string", editable: true } }, render: ({ props, writeBinding }) =>
    <input value={String(props.value)} onChange={event => writeBinding("value", event.target.value)} /> }),
  Button: defineReactComponent({ props: { text: { type: "string" } }, events: ["press"], render: ({ props, emit }) =>
    <button onClick={() => emit("press")}>{String(props.text)}</button> }),
};

let render: (spec: UISpec, data: Record<string, unknown>) => void;
if (params.has("native")) {
  const runtime = createUnfol({ components: domComponents, actions: { save } });
  let view: View | undefined;
  render = (spec, data) => {
    if (!view) view = runtime.mount(main, spec, { data });
    else {
      view.updateData(data);
      view.updateSpec(spec);
    }
  };
} else {
  const root = createRoot(main);
  const actions = { save: (args: Record<string, unknown>, _context?: ActionContext) => save(args) };
  render = (spec, data) => root.render(<UnfolView spec={spec} data={data} components={reactComponents} actions={actions} />);
}

render(makeSpec("A"), { order: { id: "A" } });
document.querySelector<HTMLButtonElement>("#switch")!.onclick = () => render(makeSpec("B"), { order: { id: "B" } });
