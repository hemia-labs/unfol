import { createQueryHost, executeInMemoryQuery } from "@unfol/core";
import { createStarterCatalog, type ViewEdit } from "@unfol/generator";
import { createUnfol } from "@unfol/runtime";
import { createStarterComponents } from "@unfol/runtime/starter";
import { startAgentWorkspace } from "./agent";

const sales = [
  { month: "2026-10", branch: "Centro", product: "Lámpara", amount: 2800 },
  { month: "2026-10", branch: "Centro", product: "Mesa", amount: 1400 },
  { month: "2026-10", branch: "Norte", product: "Mesa", amount: 1500 },
  { month: "2026-10", branch: "Norte", product: "Silla", amount: 1100 },
  { month: "2026-10", branch: "Norte", product: "Lámpara", amount: 700 },
  { month: "2026-10", branch: "Norte", product: "Banco", amount: 300 },
  { month: "2026-10", branch: "Norte", product: "Espejo", amount: 100 },
  { month: "2026-11", branch: "Centro", product: "Silla", amount: 2100 },
  { month: "2026-11", branch: "Centro", product: "Banco", amount: 1300 },
  { month: "2026-11", branch: "Centro", product: "Espejo", amount: 1000 },
  { month: "2026-11", branch: "Centro", product: "Repisa", amount: 700 },
  { month: "2026-11", branch: "Norte", product: "Mesa", amount: 1400 },
  { month: "2026-11", branch: "Norte", product: "Silla", amount: 700 },
  { month: "2026-11", branch: "Norte", product: "Repisa", amount: 500 },
  { month: "2026-11", branch: "Norte", product: "Lámpara", amount: 800 },
  { month: "2026-11", branch: "Norte", product: "Banco", amount: 450 },
  { month: "2026-11", branch: "Norte", product: "Espejo", amount: 400 },
  { month: "2026-11", branch: "Norte", product: "Repisa", amount: 350 },
];
const branches = ["Centro", "Norte"];
const registeredBranches = ["All branches", ...branches];
const monthNames: Record<string, string> = { "2026-10": "October", "2026-11": "November" };
const catalog = createStarterCatalog({
  collections: {
    sales: {
      description: "Sample retail sales in MXN.",
      row: "One sale line for a product at a branch in the reporting month.",
      operations: ["count", "sort", "limit"],
      fields: {
        month: { type: "string", description: "Reporting month in YYYY-MM format.", operations: ["filter", "group"] },
        branch: { type: "string", description: "Sales branch.", values: branches, operations: ["filter", "group"] },
        product: { type: "string", description: "Product name.", operations: ["filter", "group"] },
        amount: { type: "number", description: "Sale line amount in MXN.", unit: "MXN", operations: ["filter", "sum"] },
      },
    },
  },
  queries: {
    "sales.monthlyByBranch": {
      description: "Filter by branch, group sales by month and branch, and calculate totals in MXN.",
      args: { branch: { type: "string", values: registeredBranches, description: "Use All branches for the combined total." } },
      output: "sales",
      initial: { total: 0, monthly: [] },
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
});

function summarizeSales(branch: string) {
  if (!registeredBranches.includes(branch)) throw new Error(`Unknown branch "${branch}".`);
  const monthly = new Map<string, { month: string; branch: string; label: string; value: number }>();
  let total = 0;
  for (const sale of sales) {
    if (branch !== "All branches" && sale.branch !== branch) continue;
    const month = monthNames[sale.month]!;
    const label = `${month} · ${sale.branch}`;
    const group = monthly.get(label) ?? { month, branch: sale.branch, label, value: 0 };
    group.value += sale.amount;
    monthly.set(label, group);
    total += sale.amount;
  }
  return { total, monthly: [...monthly.values()] };
}

const runtime = createUnfol({
  catalog, components: createStarterComponents(),
  queries: createQueryHost(
    { "sales.monthlyByBranch": ({ branch }) => summarizeSales(String(branch)) },
    query => executeInMemoryQuery(query, sales),
  ),
});

async function askModel(contract: { prompt: string; schema: object }) {
  const response = await fetch("/api/agent/compose", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: contract.prompt, schema: contract.schema }),
  });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Start the local playground with pnpm dev to use the agent.");
  }
  const output = await response.json();
  if (!response.ok) throw new Error(output.message ?? "The model request failed.");
  return output;
}

startAgentWorkspace({
  runtime, catalog,
  complete: (_request, _repair, context) => askModel(context!),
  async suggestEdit(contract): Promise<ViewEdit> {
    const proposal = await askModel(contract);
    if (proposal?.ok === false) throw new Error(proposal.message);
    return proposal;
  },
});
