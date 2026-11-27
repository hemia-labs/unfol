import { createUnfol, defineComponent, type UISpec } from "@unfol/runtime";

const Heading = defineComponent({
  props: { text: { type: "string" } },
  mount({ props }) {
    const element = document.createElement("h1");
    element.textContent = String(props.text);
    return { element };
  },
});

const spec: UISpec = {
  schemaVersion: "1.0",
  root: { type: "Heading", props: { text: "Mis pedidos" } },
};

const Stack = defineComponent({
  acceptsChildren: true,
  mount() {
    const element = document.createElement("section");
    element.className = "stack";
    return { element };
  },
});

const compositionSpec: UISpec = {
  schemaVersion: "1.0",
  id: "orders-composition",
  root: {
    type: "Stack",
    children: [
      { type: "Heading", props: { text: "Pedidos atrasados" } },
      { type: "Heading", props: { text: "Asignaciones propuestas" } },
    ],
  },
};

const runtime = createUnfol({ components: { Heading, Stack } });
runtime.mount("#pedidos", spec);
runtime.mount("#composicion", compositionSpec);

declare global {
  interface Window {
    unfolDemo: {
      runtime: ReturnType<typeof createUnfol>;
      spec: UISpec;
      createUnfol: typeof createUnfol;
    };
  }
}

// Exposed for the browser acceptance tests.
window.unfolDemo = { runtime, spec, createUnfol };
