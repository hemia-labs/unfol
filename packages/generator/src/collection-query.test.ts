import { createQueryHost, executeInMemoryQuery, type CollectionQuery, type UISpec } from "@unfol/core";
import { describe, expect, it, vi } from "vitest";
import { createStarterCatalog, validateSavedView } from "./index";

const catalog = createStarterCatalog({
  collections: {
    sales: {
      description: "Sales in MXN",
      row: "One sale line",
      operations: ["count", "sort", "limit"],
      fields: {
        product: { type: "string", operations: ["group"] },
        branch: { type: "string", values: ["Norte", "Centro"], operations: ["filter", "group"] },
        amount: { type: "number", unit: "MXN", operations: ["filter", "sum"] },
      },
    },
  },
});
const query: CollectionQuery = {
  name: "ranking", collection: "sales",
  filters: [{ field: "branch", op: "eq", value: { from: "state.branch" } }],
  groupBy: [{ field: "product", as: "label" }, { field: "branch" }],
  measures: [{ op: "sum", field: "amount", as: "value" }, { op: "count", as: "lines" }],
  orderBy: [{ field: "value", direction: "desc" }, { field: "label", direction: "asc" }],
  limit: 1,
};
const spec: UISpec = {
  id: "sales", schemaVersion: "1.2", state: { branch: "Norte" }, queries: [query],
  root: { id: "chart", type: "BarChart", props: { label: "Sales" }, bind: { rows: "data.ranking" } },
};
const request = { catalog, dataShape: {} };
const rows = [
  { branch: "Norte", product: "C", amount: 3 },
  { branch: "Norte", product: "B", amount: 6 },
  { branch: "Norte", product: "C", amount: 3 },
  { branch: "Centro", product: "A", amount: 40 },
];

describe("collection queries", () => {
  it.each<[Partial<CollectionQuery>, string]>([
    [{ collection: "inventory" }, "unknown collection"],
    [{ groupBy: [{ field: "missing" }] }, "groupBy[0].field: unknown field"],
    [{ groupBy: [{ field: "amount" }] }, 'amount" does not allow group'],
    [{ measures: [{ op: "sum", field: "product", as: "value" }] }, 'requires a numeric field, received "product"'],
    [{ measures: [{ op: "count", as: "label" }] }, 'expected a unique output field'],
    [{ orderBy: [{ field: "amount", direction: "desc" }] }, 'unknown output field "amount"'],
    [{ filters: [{ field: "branch", op: "eq", value: { from: "state.missing" } }] }, "filters[0].value: missing or incompatible"],
    [{ filters: [{ field: "branch", op: "eq", value: "Other" }] }, "filters[0].value: missing or incompatible"],
    [{ limit: 0 }, "queries[0].limit"],
  ])("rejects an invalid query before binding its result (%j)", (change, message) => {
    expect(validateSavedView({ ...spec, queries: [{ ...query, ...change }] }, request))
      .toMatchObject({ ok: false, message: expect.stringContaining(message) });
  });

  it("checks projected types, query output ownership, and table column names", () => {
    expect(validateSavedView(spec, request)).toMatchObject({ ok: true });
    expect(validateSavedView({ ...spec, queries: [{ ...query, groupBy: [{ field: "product" }, { field: "branch" }], orderBy: [] }] }, request))
      .toMatchObject({ ok: false, message: expect.stringContaining("root.bind.rows") });
    const table = { id: "table", type: "Table", props: { label: "Sales", columns: ["product"] }, bind: spec.root.bind };
    expect(validateSavedView({ ...spec, root: table }, request))
      .toMatchObject({ ok: false, message: expect.stringContaining("root.props.columns") });
    expect(validateSavedView({ ...spec, queries: [query, { ...query, name: "rankingStatus" }] }, request))
      .toMatchObject({ ok: false, message: expect.stringContaining("unique data output") });
  });

  it("passes resolved filters to the host and publishes one sorted and limited result", async () => {
    const factory = createQueryHost({}, (plan, { signal }) => {
      expect(signal.aborted).toBe(false);
      expect(plan.filters?.[0]?.value).toBe("Norte");
      return executeInMemoryQuery(plan, rows);
    });
    const session = factory(spec, undefined, spec.state!, {}, catalog.collections);
    const publish = vi.fn();
    expect(session.withData({})).toMatchObject({ ranking: [], rankingStatus: "loading" });
    session.update(spec.state!, publish);
    await vi.waitFor(() => expect(publish).toHaveBeenCalledWith({
      ranking: [{ label: "B", branch: "Norte", value: 6, lines: 1 }],
      rankingStatus: "ready",
    }));
    session.update({ branch: "Norte", other: true }, publish);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(() => session.checkData({ ranking: [] })).toThrow("read-only");
    session.close();
  });

  it("counts matched rows and returns zero for a filtered total without groups", () => {
    const total = { name: "totals", collection: "sales", measures: [{ op: "count", as: "lines" }] } as const;
    const measurements = [...total.measures, { op: "sum", field: "amount", as: "value" } as const];
    expect(executeInMemoryQuery({ ...total, measures: measurements }, rows)).toEqual([{ lines: 4, value: 52 }]);
    expect(executeInMemoryQuery({
      ...total, measures: measurements, filters: [{ field: "amount", op: "gt", value: 50 }],
    }, rows)).toEqual([{ lines: 0, value: 0 }]);
  });
});
