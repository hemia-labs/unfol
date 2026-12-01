import { UnfolView, defineReactComponent } from "@unfol/react";
import { StrictMode, useId, useState } from "react";
import { createRoot } from "react-dom/client";

function OrderField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange(value: string): void;
}) {
  const id = useId();
  return (
    <div className="search-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        placeholder="A-17"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </div>
  );
}

const components = {
  Stack: defineReactComponent({
    acceptsChildren: true,
    render: ({ children }) => (
      <form className="search-stack" onSubmit={(event) => event.preventDefault()}>{children}</form>
    ),
  }),
  OrderField: defineReactComponent({
    props: { label: { type: "string" }, value: { type: "string", editable: true } },
    render: ({ props, writeBinding }) => (
      <OrderField
        label={String(props.label)}
        value={String(props.value)}
        onChange={(value) => writeBinding("value", value)}
      />
    ),
  }),
  Button: defineReactComponent({
    props: { text: { type: "string" } },
    events: ["press"],
    render: ({ props, emit }) => (
      <button className="search-button" type="submit" onClick={() => emit("press")}>
        {String(props.text)}
      </button>
    ),
  }),
  Result: defineReactComponent({
    props: { text: { type: "string" } },
    render: ({ props }) => <p role="status">{String(props.text)}</p>,
  }),
};

const spec = {
  schemaVersion: "1.0",
  state: { order: "" },
  root: {
    type: "Stack",
    children: [
      { type: "OrderField", props: { label: "Order number" }, bind: { value: "state.order" } },
      { type: "Button", props: { text: "Find order" }, on: {
        press: { action: "orders.search", args: { order: { from: "state.order" } } },
      } },
      { type: "Result", bind: { text: "data.result" } },
    ],
  },
};

const orders = new Map([["A-17", "Preparing"], ["B-22", "In transit"]]);

function OrdersDemo() {
  const [result, setResult] = useState("Enter an order number to search.");
  return (
    <UnfolView
      spec={spec}
      components={components}
      data={{ result }}
      actions={{
        "orders.search": ({ order }) => {
          const query = String(order);
          const status = orders.get(query);
          setResult(status ? `${query} · ${status}` : `Order ${query} was not found.`);
        },
      }}
    />
  );
}

createRoot(document.querySelector("#react-example")!).render(<StrictMode><OrdersDemo /></StrictMode>);
