import { createStarterCatalog, type DataCatalog, type QueryHandlers } from "@unfol/generator";
import type { UINode, UISpec } from "@unfol/runtime";

const sales = [
  { month: "October", branch: "Centro", amount: 2800 },
  { month: "October", branch: "Centro", amount: 1400 },
  { month: "October", branch: "Norte", amount: 3700 },
  { month: "November", branch: "Centro", amount: 5100 },
  { month: "November", branch: "Norte", amount: 2600 },
  { month: "November", branch: "Norte", amount: 2000 },
];
export const branches = ["All branches", "Centro", "Norte"];
export const dataCatalog = {
  queries: {
    "sales.monthlyByBranch": {
      description: "Filter by branch, group sales by month and branch, and calculate totals in MXN.",
      args: { branch: { type: "string", description: "All branches, Centro or Norte." } },
      output: "sales",
      result: {
        type: "object",
        properties: {
          total: { type: "number", description: "Total sales for the selected branches and months in MXN." },
          monthly: {
            type: "array",
            items: {
              type: "object",
              properties: {
                month: { type: "string", description: "Reporting month." },
                branch: { type: "string", description: "Branch name." },
                label: { type: "string", description: "Month and branch for the chart category." },
                value: { type: "number", description: "Sum of sales in MXN for that month and branch." },
              },
            },
          },
        },
      },
    },
  },
} satisfies DataCatalog;

export const queries: QueryHandlers = {
  "sales.monthlyByBranch": ({ branch }) => summarizeSales(String(branch)),
};
export const catalog = createStarterCatalog({
  actions: {
    "sales.filter": { description: "Refresh the monthly totals for a branch.", args: { branch: { type: "string" } }, updates: ["sales"] },
  },
});

export function summarizeSales(branch: string) {
  if (!branches.includes(branch)) throw new Error(`Unknown branch "${branch}".`);
  const monthly = new Map<string, { month: string; branch: string; label: string; value: number }>();
  let total = 0;
  for (const sale of sales) {
    if (branch !== "All branches" && sale.branch !== branch) continue;
    const label = `${sale.month} · ${sale.branch}`;
    const group = monthly.get(label) ?? { month: sale.month, branch: sale.branch, label, value: 0 };
    group.value += sale.amount;
    monthly.set(label, group);
    total += sale.amount;
  }
  return { total, monthly: [...monthly.values()] };
}

export function salesMetric(route = "data.sales"): UINode {
  return { id: "metric", type: "Metric", props: { label: "Total sales", unit: "MXN" }, bind: { value: `${route}.total` } };
}

export function salesSpec(route: string, complete: boolean): UISpec {
  const analysis: UINode[] = [
    {
      id: "branch", type: "Filter", props: { label: "Branch", options: branches }, bind: { value: "state.branch" },
      on: { change: { action: "sales.filter", args: { branch: { from: "state.branch" } } } },
    },
    { id: "chart", type: "BarChart", props: { label: "Monthly sales by branch", unit: "MXN" }, bind: { rows: `${route}.monthly` } },
  ];
  if (complete) analysis.push({
    id: "table", type: "Table", props: { label: "Monthly sales totals (MXN)", columns: ["month", "branch", "value"] },
    bind: { rows: `${route}.monthly` },
  });
  return {
    id: "sales-view", schemaVersion: "1.2", state: { note: "", branch: "All branches" },
    root: {
      id: "sales-view-root", type: "Stack", children: [
        { id: "analysis", type: "Section", props: { title: "Sales analysis" }, children: analysis },
        ...(complete ? [{
          id: "notes", type: "Section", props: { title: "Review notes" },
          children: [{ id: "note", type: "TextField", props: { label: "Notes" }, bind: { value: "state.note" } }],
        }] : []),
      ],
    },
  };
}
