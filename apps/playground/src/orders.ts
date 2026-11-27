import { createUnfol, defineComponent, type UISpec } from "@unfol/runtime";

const statuses = {
  delivered: "Entregado",
  shipped: "En camino",
  preparing: "En preparación",
  cancelled: "Cancelado",
};

type Order = {
  id: string;
  date: string;
  product: string;
  status: keyof typeof statuses;
  total: number;
};

const orders: Order[] = [
  { id: "#1048", date: "24 nov 2026", product: "Audífonos inalámbricos", status: "preparing", total: 1299 },
  { id: "#1047", date: "22 nov 2026", product: "Mochila urbana", status: "shipped", total: 849 },
  { id: "#1046", date: "19 nov 2026", product: "Lámpara de escritorio", status: "delivered", total: 649 },
  { id: "#1045", date: "15 nov 2026", product: "Termo de acero", status: "delivered", total: 389 },
  { id: "#1044", date: "12 nov 2026", product: "Teclado compacto", status: "cancelled", total: 1099 },
];

const currency = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

const Orders = defineComponent({
  props: { title: { type: "string" }, orders: { type: "array" } },
  mount({ props }) {
    const element = document.createElement("div");
    element.innerHTML = `
      <div class="orders-heading">
        <div>
          <h1></h1>
          <p class="orders-count" role="status"></p>
        </div>
        <label class="status-filter">
          Estado
          <select>
            <option value="">Todos los estados</option>
          </select>
        </label>
      </div>
      <div class="table-scroll" role="region" aria-label="Pedidos de ejemplo" tabindex="0">
        <table aria-label="Mis pedidos">
          <thead>
            <tr>
              <th scope="col">Pedido</th>
              <th scope="col">Producto</th>
              <th scope="col">Estado</th>
              <th scope="col">Total <span>(MXN)</span></th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
        <p class="orders-empty" hidden>No hay pedidos con este estado.</p>
      </div>
    `;
    element.querySelector("h1")!.textContent = String(props.title);
    const filter = element.querySelector("select")!;
    for (const [value, label] of Object.entries(statuses)) {
      filter.add(new Option(label, value));
    }

    const count = element.querySelector(".orders-count")!;
    const empty = element.querySelector<HTMLParagraphElement>(".orders-empty")!;
    const body = element.querySelector("tbody")!;

    const rows = (props.orders as Order[]).map((order) => {
      const row = body.insertRow();
      const id = document.createElement("th");
      id.scope = "row";
      id.textContent = order.id;
      const date = document.createElement("span");
      date.className = "order-date";
      date.textContent = order.date;
      id.append(date);
      row.append(id);

      row.insertCell().textContent = order.product;
      const status = document.createElement("span");
      status.className = "status";
      status.dataset.status = order.status;
      status.textContent = statuses[order.status];
      row.insertCell().append(status);
      row.insertCell().textContent = currency.format(order.total);
      return { row, status: order.status };
    });

    function applyFilter() {
      const selected = filter.value;
      let visibleCount = 0;
      for (const { row, status } of rows) {
        row.hidden = selected !== "" && status !== selected;
        if (!row.hidden) visibleCount++;
      }
      count.textContent = `${visibleCount} ${visibleCount === 1 ? "pedido" : "pedidos"}`;
      empty.hidden = visibleCount !== 0;
    }

    applyFilter();
    filter.addEventListener("change", applyFilter);
    return {
      element,
      unmount() {
        filter.removeEventListener("change", applyFilter);
      },
    };
  },
});

const spec: UISpec = {
  schemaVersion: "1.0",
  root: { type: "Orders", props: { title: "Mis pedidos", orders } },
};

const runtime = createUnfol({ components: { Orders } });

try {
  runtime.mount("#pedidos", spec);
} catch (error) {
  document.querySelector("#pedidos")!.textContent =
    error instanceof Error ? error.message : String(error);
}
