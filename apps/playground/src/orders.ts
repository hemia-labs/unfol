import { createUnfol, defineComponent, type UISpec } from "@unfol/runtime";

const statuses = {
  delivered: "Delivered",
  shipped: "In transit",
  preparing: "Preparing",
  cancelled: "Canceled",
};

type Order = {
  id: string;
  date: string;
  product: string;
  status: keyof typeof statuses;
  total: number;
};

const orders: Order[] = [
  { id: "#1048", date: "Nov 24, 2026", product: "Wireless headphones", status: "preparing", total: 1299 },
  { id: "#1047", date: "Nov 22, 2026", product: "City backpack", status: "shipped", total: 849 },
  { id: "#1046", date: "Nov 19, 2026", product: "Desk lamp", status: "delivered", total: 649 },
  { id: "#1045", date: "Nov 15, 2026", product: "Stainless steel flask", status: "delivered", total: 389 },
  { id: "#1044", date: "Nov 12, 2026", product: "Compact keyboard", status: "cancelled", total: 1099 },
];

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "MXN" });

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
          Status
          <select>
            <option value="">All statuses</option>
          </select>
        </label>
      </div>
      <div class="table-scroll" role="region" aria-label="Sample orders" tabindex="0">
        <table aria-label="My orders">
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Product</th>
              <th scope="col">Status</th>
              <th scope="col">Total <span>(MXN)</span></th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
        <p class="orders-empty" hidden>No orders have this status.</p>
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
      count.textContent = `${visibleCount} ${visibleCount === 1 ? "order" : "orders"}`;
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
  root: { type: "Orders", props: { title: "My orders", orders } },
};

const runtime = createUnfol({ components: { Orders } });

try {
  runtime.mount("#orders", spec);
} catch (error) {
  document.querySelector("#orders")!.textContent =
    error instanceof Error ? error.message : String(error);
}
