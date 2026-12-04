import { describe, expect, it, vi } from "vitest";
import type { UISpec } from "@unfol/core";
import { createGenerator, validateSavedView, type GenerateRequest } from "./index";

const request: GenerateRequest = {
  prompt: "Search orders by number and show their status",
  schemaVersion: "1.0",
  catalog: {
    components: {
      Stack: { acceptsChildren: true },
      Input: { props: { value: { type: "string", editable: true } } },
      Button: { events: ["press"] },
      Table: { props: {
        columns: { type: "array", items: { type: "string" }, required: true },
        rows: { type: "array", items: { type: "object" }, required: true },
      } },
    },
    actions: { "orders.search": { description: "Search for an order", args: { query: { type: "string" } } } },
    required: [
      { type: "Button", on: { press: { action: "orders.search", args: { query: { from: "state.query" } } } } },
    ],
  },
  dataShape: {
    orders: { type: "array", items: { type: "object", properties: { number: { type: "string" }, status: { type: "string" } } } },
  },
};
const spec: UISpec = {
  schemaVersion: "1.0",
  state: { query: "" },
  root: {
    type: "Stack",
    children: [
      { type: "Input", bind: { value: "state.query" } },
      { type: "Button", on: { press: { action: "orders.search", args: { query: { from: "state.query" } } } } },
      { type: "Table", props: { columns: ["number", "status"] }, bind: { rows: "data.orders" } },
    ],
  },
};

describe("generate", () => {
  it("passes the provider the integration request and accepts its validated JSON", async () => {
    const model = vi.fn().mockResolvedValue(JSON.stringify(spec));
    expect(await createGenerator(model)(request)).toEqual({ ok: true, spec });
    expect(model).toHaveBeenCalledExactlyOnceWith(request);
  });

  it("lets the host rename actions using its own catalog", async () => {
    const renamed = structuredClone(spec);
    const button = renamed.root.children?.[1];
    button!.on!.press!.action = "orders.find";
    const newRequest = {
      ...request,
      catalog: { ...request.catalog, actions: { "orders.find": request.catalog.actions["orders.search"]! }, required: [button!] },
    };
    expect(await createGenerator(async () => renamed)(newRequest)).toEqual({ ok: true, spec: renamed });
  });

  it("reports a missing required capability without consulting the model", async () => {
    const model = vi.fn();
    expect(await createGenerator(model)({ ...request, catalog: { ...request.catalog, actions: {} } }))
      .toEqual({ ok: false, code: "MISSING_CAPABILITY", message: "Missing action orders.search." });
    expect(model).not.toHaveBeenCalled();
  });

  it("can report a missing capability identified by the provider", async () => {
    const response = { ok: false, code: "MISSING_CAPABILITY", message: "Sales by region are unavailable." };
    expect(await createGenerator(async () => response)(request)).toEqual(response);
  });

  it("accepts a spec wrapped in a successful provider response", async () => {
    expect(await createGenerator(async () => ({ ok: true, spec }))(request)).toEqual({ ok: true, spec });
  });

  it.each(["ok", "spec", "code", "message"])("rejects a provider getter for %s without reading it", async key => {
    const output = key === "ok" || key === "spec"
      ? { ok: true, spec } : { ok: false, code: "MISSING_CAPABILITY", message: "Unavailable." };
    const get = vi.fn(() => { throw new Error("Unreadable provider output"); });
    Object.defineProperty(output, key, { enumerable: true, get });
    await expect(createGenerator(async () => output)(request)).resolves.toMatchObject({ ok: false, code: "INVALID_SPEC" });
    expect(get).not.toHaveBeenCalled();
  });

  it("reports unreadable provider envelopes and saved specs", async () => {
    const unreadable = new Proxy(spec, { getOwnPropertyDescriptor() { throw new Error("Unreadable spec"); } });
    await expect(createGenerator(async () => unreadable)(request)).resolves.toMatchObject({ ok: false, code: "INVALID_SPEC" });
    expect(validateSavedView(unreadable, request)).toEqual({ ok: false, code: "INVALID_SPEC", message: "The spec could not be read." });
  });

  it.each([
    ["unknown component", { ...spec, root: { type: "Iframe" } }],
    ["unsupported schema version", { ...spec, schemaVersion: "2.0" }],
    ["invalid JSON", "not JSON"],
    ["invalid editable binding", { ...spec, root: { type: "Input", bind: { value: "data.orders" } } }],
    ["missing required event", { ...spec, root: { type: "Button" } }],
    ["undeclared child slot", { ...spec, root: { type: "Button", children: [{ type: "Input" }] } }],
    ["unexpected action", { ...spec, root: { type: "Button", on: { press: { action: "other" } } } }],
  ])("rejects %s", async (_, value) => {
    expect(await createGenerator(async () => value)(request)).toMatchObject({ ok: false, code: "INVALID_SPEC" });
  });

  it("rejects a column absent from the host's declared row fields", async () => {
    const proposed = structuredClone(spec);
    proposed.root.children![2]!.props!.columns = ["number", "total"];
    const generate = createGenerator(async () => proposed);
    expect(await generate(request)).toEqual({
      ok: false, code: "INVALID_SPEC", message: "root.children[2].props.columns: columns must exist in the bound rows.",
    });
  });

  it("rejects omitted required props before returning a spec", async () => {
    const proposed = structuredClone(spec);
    delete proposed.root.children![2]!.props;
    expect(await createGenerator(async () => proposed)(request)).toEqual({
      ok: false, code: "INVALID_SPEC", message: "root.children[2].props.columns: required property.",
    });
  });

  it.each(["state", "literal"])("checks effective columns against %s rows", async (source) => {
    const proposed = structuredClone(spec);
    const table = proposed.root.children![2]!;
    const rows = [{ number: "A-17", status: "pending" }, { number: "B-22" }];
    if (source === "state") {
      proposed.state = { ...proposed.state, rows };
      table.bind = { rows: "state.rows" };
    } else {
      delete table.bind;
      table.props!.rows = rows;
    }
    const generate = createGenerator(async () => proposed);
    expect(await generate(request)).toMatchObject({
      ok: false, code: "INVALID_SPEC", message: "root.children[2].props.columns: columns must exist in the bound rows.",
    });
    table.props!.columns = ["number"];
    expect(await generate(request)).toMatchObject({ ok: true });
  });

  it.each([
    { columns: ["number", "status"], valid: true },
    { columns: ["number", "total"], valid: false },
  ])("validates the effective columns from state ($columns)", async ({ columns, valid }) => {
    const proposed = structuredClone(spec);
    proposed.state = { ...proposed.state, columns };
    const table = proposed.root.children![2]!;
    table.bind = { ...table.bind, columns: "state.columns" };

    const result = await createGenerator(async () => proposed)(request);
    expect(result).toEqual(valid ? { ok: true, spec: proposed } : {
      ok: false, code: "INVALID_SPEC", message: "root.children[2].bind.columns: columns must exist in the bound rows.",
    });
  });

  it("rejects a column binding whose values cannot be checked from the data shape", async () => {
    const proposed = structuredClone(spec);
    const table = proposed.root.children![2]!;
    table.bind = { ...table.bind, columns: "data.columns" };
    const withColumns: GenerateRequest = {
      ...request,
      dataShape: { ...request.dataShape, columns: { type: "array", items: { type: "string" } } },
    };

    expect(await createGenerator(async () => proposed)(withColumns)).toEqual({
      ok: false, code: "INVALID_SPEC", message: "root.children[2].bind.columns: columns must exist in the bound rows.",
    });
  });

  it("reports provider errors", async () => {
    const generate = createGenerator(async () => { throw new Error("Service unavailable"); });
    expect(await generate(request)).toEqual({ ok: false, code: "MODEL_ERROR", message: "Service unavailable" });
  });
});

describe("validate collection templates against item and local state shapes", () => {
  const config: GenerateRequest = { ...request, schemaVersion: "1.1", catalog: { ...request.catalog, required: [] } };
  const repeat = { from: "data.orders", key: "number", state: { draft: "" },
    template: { type: "Button", on: { press: { action: "orders.search", args: { query: { from: "data.number" } } } } } };
  const generate = (changes = {}) => createGenerator(async () => ({ schemaVersion: "1.1", state: { outer: "" },
    root: { type: "Stack", repeat: { ...repeat, ...changes } } }))(config);
  it("accepts scoped bindings and arguments", async () => {
    expect((await generate()).ok).toBe(true);
    expect((await generate({ template: { type: "Input", bind: { value: "state.draft" } } })).ok).toBe(true);
  });
  it.each([
    { from: "data.unknown" }, { key: "missing" },
    { template: { type: "Input", bind: { value: "state.outer" } } },
    { template: { type: "Button", on: { press: { action: "orders.search", args: { query: { from: "data.orders" } } } } } },
  ])("rejects missing fields and outer-scope references", async (changes) => {
    expect(await generate(changes)).toMatchObject({ ok: false, code: "INVALID_SPEC" });
  });
});

it("validates nested record fields against the declared shape at the exact binding", async () => {
  const config: GenerateRequest = { ...request, schemaVersion: "1.2", catalog: { ...request.catalog, required: [],
    components: { ...request.catalog.components, Label: { props: { text: { type: "string" } } } } },
    dataShape: { orders: { type: "array", items: { type: "object", properties: {
      id: { type: "number" }, customer: { type: "object", properties: { name: { type: "string" } } },
    } } } } };
  const generate = (route: string) => createGenerator(async () => ({ schemaVersion: "1.2", root: {
    type: "Stack", repeat: { from: "data.orders", key: "id", template: { type: "Label", bind: { text: route } } },
  } }))(config);
  expect((await generate("item.customer.name")).ok).toBe(true);
  for (const route of ["item.customer.unknown", "item.customer.toString", "item..name", "item.id"]) {
    expect(await generate(route)).toMatchObject({ ok: false, message: expect.stringContaining("root.repeat.template.bind.text") });
  }
});

it("restores an older catalog and validates a custom projection in another domain without inference", async () => {
  const { validateSavedView } = await import("./index");
  const config: GenerateRequest = { prompt: "List stations", schemaVersion: "1.2", catalog: {
    version: "weather/1", actions: {}, components: { StationList: { props: {
      readings: { type: "array" }, metrics: { type: "array" },
    }, constraints: [{ fields: "metrics", records: "readings" }] } },
  }, dataShape: { sites: { type: "array", items: { type: "object", properties: { rain: { type: "number" } } } } } };
  const node = { type: "StationList", props: { metrics: ["rain"] }, bind: { readings: "data.sites" } };
  const model = vi.fn(async () => ({ schemaVersion: "1.2", root: node }));
  const generated = await createGenerator(model)(config);
  if (!generated.ok) throw new Error(generated.message);
  expect(generated.spec.catalogVersion).toBe("weather/1");
  const upgraded = { ...config, catalog: { ...config.catalog, version: "weather/2", compatibleVersions: ["weather/1"] } };
  expect(validateSavedView(generated.spec, upgraded).ok).toBe(true);
  expect(validateSavedView(generated.spec, { ...config, catalog: { ...config.catalog, version: "other" } })).toMatchObject({ ok: false, code: "MISSING_CAPABILITY" });
  expect(validateSavedView({ ...generated.spec, root: { ...node, props: { metrics: ["unknown"] } } }, upgraded)).toMatchObject({
    ok: false, message: expect.stringContaining("root.props.metrics"),
  });
  expect(model).toHaveBeenCalledTimes(1);
});

it("validates derived boolean props and tracked actions before returning a proposal", async () => {
  const config: GenerateRequest = { ...request, schemaVersion: "1.2", catalog: {
    ...request.catalog, required: [], components: { Button: { props: { disabled: { type: "boolean" } }, events: ["press"] } },
  } };
  const node = { type: "Button", conditions: { disabled: { from: "state.query", equals: "" } },
    on: { press: { action: "orders.search", status: "saving", args: { query: { from: "state.query" } } } } };
  const run = (root: unknown) => createGenerator(async () => ({ schemaVersion: "1.2", state: { query: "", saving: "idle" }, root }))(config);
  expect((await run(node)).ok).toBe(true);
  expect(await run({ ...node, conditions: { disabled: { from: "state.query", equals: true } } })).toMatchObject({
    ok: false, message: expect.stringContaining("root.conditions.disabled"),
  });
  expect(await run({ ...node, on: { press: { ...node.on.press, status: "absent" } } })).toMatchObject({
    ok: false, message: expect.stringContaining("root.on.press.status"),
  });
});
