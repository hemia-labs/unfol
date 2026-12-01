import {
  defineComponent,
  type Registry,
  type UISpec,
  type View,
} from "@unfol/runtime";

export type OrderRow = { numero: string; estado: string };

export type SearchError = {
  code: "SEARCH_ERROR" | "INVALID_ORDER_ROWS";
  message: string;
};

export type OrderRowsResult =
  | { ok: true; value: OrderRow[] }
  | { ok: false; message: string };

const Stack = defineComponent({
  acceptsChildren: true,
  mount() {
    const element = document.createElement("section");
    element.className = "search-stack";
    return { element };
  },
});

const Heading = defineComponent({
  props: { text: { type: "string" } },
  mount({ props }) {
    const element = document.createElement("h1");
    element.textContent = String(props.text);
    return { element };
  },
});

const Input = defineComponent({
  props: {
    label: { type: "string" },
    value: { type: "string", editable: true },
  },
  mount({ props, writeBinding }) {
    const element = document.createElement("label");
    element.className = "search-field";
    const caption = document.createElement("span");
    const field = document.createElement("input");
    field.type = "search";
    field.autocomplete = "off";
    element.append(caption, field);

    function update(next: Record<string, unknown>) {
      caption.textContent = String(next.label);
      if (field.value !== next.value) field.value = String(next.value);
    }
    update(props);

    const onInput = () => writeBinding("value", field.value);
    field.addEventListener("input", onInput);

    return {
      element,
      update,
      unmount() {
        field.removeEventListener("input", onInput);
      },
    };
  },
});

const Button = defineComponent({
  props: { text: { type: "string" } },
  events: ["press"],
  mount({ props, emit }) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "search-button";
    element.textContent = String(props.text);
    const onClick = () => emit("press");
    element.addEventListener("click", onClick);

    return {
      element,
      update(next) {
        element.textContent = String(next.text);
      },
      unmount() {
        element.removeEventListener("click", onClick);
      },
    };
  },
});

const Table = defineComponent({
  props: {
    columns: { type: "array", required: true },
    rows: { type: "array", required: true },
  },
  mount({ props }) {
    const element = document.createElement("div");
    element.className = "search-results";
    const table = document.createElement("table");
    table.setAttribute("aria-label", "Resultados de la búsqueda");
    const head = table.createTHead();
    const headerRow = head.insertRow();
    const body = table.createTBody();
    element.append(table);

    function update(next: Record<string, unknown>) {
      const columns = next.columns as string[];
      headerRow.replaceChildren();
      for (const column of columns) {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = column === "numero" ? "Pedido" : "Estado";
        headerRow.append(th);
      }

      body.replaceChildren();
      for (const row of next.rows as OrderRow[]) {
        const tr = body.insertRow();
        for (const column of columns) {
          const cell = tr.insertCell();
          const value = row[column as keyof OrderRow];
          if (column === "estado") {
            const status = document.createElement("span");
            status.className = "search-status";
            status.textContent = value;
            cell.append(status);
          } else {
            cell.textContent = value;
          }
        }
      }
    }
    update(props);

    return { element, update };
  },
});

export const searchSpec: UISpec = {
  schemaVersion: "1.0",
  id: "order-search",
  state: { query: "" },
  root: {
    type: "Stack",
    children: [
      { type: "Heading", props: { text: "Mis pedidos" } },
      {
        type: "Input",
        props: { label: "Número de pedido" },
        bind: { value: "state.query" },
      },
      {
        type: "Button",
        props: { text: "Buscar" },
        on: {
          press: {
            action: "orders.search",
            args: { query: { from: "state.query" } },
          },
        },
      },
      {
        type: "Table",
        props: { columns: ["numero", "estado"] },
        bind: { rows: "data.orders" },
      },
    ],
  },
};

export function parseOrderRows(raw: unknown): OrderRowsResult {
  if (!Array.isArray(raw)) {
    return { ok: false, message: "La respuesta del ERP no es una lista de pedidos." };
  }

  const value: OrderRow[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const row = raw[index];
    if (typeof row !== "object" || row === null) {
      return { ok: false, message: `El pedido en la posición ${index + 1} no es un objeto.` };
    }

    const record = row as Record<string, unknown>;
    if (typeof record.numero !== "string" || typeof record.estado !== "string") {
      return {
        ok: false,
        message: `El pedido en la posición ${index + 1} no tiene "numero" y "estado" de texto.`,
      };
    }

    value.push({ numero: record.numero, estado: record.estado });
  }

  return { ok: true, value };
}

/**
 * Only the latest search of each view may publish rows or errors.
 * The response is validated before it reaches view.updateData().
 */
export function createSearchIntegration(options: {
  search: (query: string) => unknown | Promise<unknown>;
  onError: (error: SearchError) => void;
}): Registry {
  const latestSearchByView = new WeakMap<View, symbol>();

  return {
    components: { Stack, Heading, Input, Button, Table },
    actions: {
      async "orders.search"(args, view) {
        const requestId = Symbol("orders.search");
        latestSearchByView.set(view, requestId);
        const query = String(args.query ?? "");

        let raw: unknown;
        try {
          raw = await options.search(query);
        } catch (error) {
          if (view.active && latestSearchByView.get(view) === requestId) {
            options.onError({
              code: "SEARCH_ERROR",
              message: error instanceof Error ? error.message : String(error),
            });
          }
          return;
        }

        if (!view.active || latestSearchByView.get(view) !== requestId) return;

        const rows = parseOrderRows(raw);
        if (!rows.ok) {
          options.onError({ code: "INVALID_ORDER_ROWS", message: rows.message });
          return;
        }

        view.updateData({ orders: rows.value });
      },
    },
  };
}
