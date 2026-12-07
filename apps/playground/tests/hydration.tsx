import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { UnfolView, defineReactComponent } from "@unfol/react";
import type { UISpec } from "@unfol/runtime";

const Cell = defineReactComponent({
  props: { text: { type: "string" } },
  render: ({ props }) => <td>{String(props.text)}</td>,
});

const Row = defineReactComponent({
  acceptsChildren: true,
  props: { label: { type: "string" } },
  render: ({ props, children }) => <tr><th>{String(props.label)}</th>{children}</tr>,
});

const spec: UISpec = {
  schemaVersion: "1.2",
  root: {
    type: "Row",
    props: { label: "Order" },
    children: [{ type: "Cell", props: { text: "A-17" } }],
  },
};

const view = <table><tbody><UnfolView spec={spec} components={{ Row, Cell }} /></tbody></table>;
const container = document.getElementById("root")!;
const errors: unknown[] = [];
(window as unknown as { hydrationErrors: unknown[] }).hydrationErrors = errors;
container.innerHTML = renderToString(view);
hydrateRoot(container, view, { onRecoverableError: error => errors.push(error) });
