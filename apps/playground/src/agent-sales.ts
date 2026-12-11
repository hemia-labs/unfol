import { createQueryHost } from "@unfol/core";
import { createStarterCatalog, type ViewEdit } from "@unfol/generator";
import { createUnfol } from "@unfol/runtime";
import { createStarterComponents } from "@unfol/runtime/starter";
import { startAgentWorkspace } from "./agent";

const sales = [
  { month: "October", branch: "Centro", amount: 2800 },
  { month: "October", branch: "Centro", amount: 1400 },
  { month: "October", branch: "Norte", amount: 3700 },
  { month: "November", branch: "Centro", amount: 5100 },
  { month: "November", branch: "Norte", amount: 2600 },
  { month: "November", branch: "Norte", amount: 2000 },
];
const branches = ["All branches", "Centro", "Norte"];
const catalog = createStarterCatalog({
  queries: {
    "sales.monthlyByBranch": {
      description: "Filter by branch, group sales by month and branch, and calculate totals in MXN.",
      args: { branch: { type: "string", values: branches, description: "Use All branches for the combined total." } },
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

const runtime = createUnfol({
  catalog, components: createStarterComponents(),
  queries: createQueryHost({ "sales.monthlyByBranch": ({ branch }) => summarizeSales(String(branch)) }),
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
