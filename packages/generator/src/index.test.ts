import { describe, expect, it, vi } from "vitest";
import { layoutContracts } from "@unfol/core";
import type { Catalog, SpecMigration, UISpec } from "@unfol/core";
import { createGenerator, openSavedTool, validateSavedView, type GenerateRequest, type LayoutDiagnostic } from "./index";

it("validates a local state action against the current scope and event", () => {
  const catalog: Catalog = { components: { Button: { events: ["press"] } }, actions: {} };
  const makeSpec = (path = "state.detail.open", value: string | boolean = true): UISpec => ({
    schemaVersion: "1.2", state: { detail: { open: false } }, root: {
      type: "Button", on: { press: { action: "state.set", setState: { path, value } } },
    },
  });
  const validate = (input: UISpec) => validateSavedView(input, { catalog, dataShape: {} });
  expect(validate(makeSpec())).toMatchObject({ ok: true });
  for (const path of ["data.detail.open", "state.absent", "item.detail.open"]) {
    expect(validate(makeSpec(path))).toMatchObject({ ok: false, message: expect.stringContaining("setState") });
  }
  expect(validate(makeSpec("state.detail.open", "true"))).toMatchObject({ ok: false });
  expect(validateSavedView(makeSpec(), { dataShape: {}, catalog: {
    ...catalog, components: { Button: { events: ["press"], eventActions: { press: [] } } },
  } })).toMatchObject({ ok: false });
});

it("validates structured column keys and constrains repeated child types", () => {
  const catalog: Catalog = { actions: {}, components: {
    Table: {
      acceptsChildren: true, childTypes: ["TableRow"],
      requiredSources: [["prop.columns"], ["prop.rows", "children", "repeat"]],
      constraints: [{ fields: "columns", records: "rows", fieldKey: "field" }],
      props: {
        columns: { type: "array", minItems: 1, items: { type: "object",
          properties: { field: { type: "string" }, label: { type: "string" } },
          optionalProperties: { align: { type: "string", values: ["start", "end"] } },
        } },
        rows: { type: "array", items: { type: "object" } },
      },
    },
    TableRow: {}, Button: {},
  } };
  const options = { catalog, dataShape: {
    inventory: { type: "array", items: { type: "object", properties: { sku: { type: "string" } } } },
  } } as const;
  const validate = (root: UISpec["root"]) => validateSavedView({ schemaVersion: "1.2", root }, options);
  const table: UISpec["root"] = { type: "Table",
    props: { columns: [{ field: "sku", label: "SKU" }] },
    bind: { rows: "data.inventory" },
  };
  expect(validate(table)).toMatchObject({ ok: true });
  expect(validate({ type: "Table" })).toMatchObject({
    ok: false, message: expect.stringContaining("provide prop.columns"),
  });
  expect(validate({ ...table, bind: undefined, children: [] })).toMatchObject({
    ok: false, message: expect.stringContaining("provide prop.rows or children or repeat"),
  });
  expect(validate({ ...table, props: { columns: [] } })).toMatchObject({
    ok: false, message: expect.stringContaining("invalid property"),
  });
  expect(validate({ ...table, props: { columns: [{ field: "missing", label: "SKU" }] } })).toMatchObject({
    ok: false, message: expect.stringContaining("must exist in the bound rows"),
  });
  expect(validate({ ...table, props: { columns: [{ field: "sku", label: "SKU", align: true }] } })).toMatchObject({
    ok: false, message: expect.stringContaining("invalid property"),
  });
  const repeat = { from: "data.inventory", key: "sku", template: { type: "TableRow" } };
  expect(validate({ ...table, bind: undefined, repeat })).toMatchObject({ ok: true });
  expect(validate({ ...table, bind: undefined, repeat: { ...repeat, template: { type: "Button" } } })).toMatchObject({
    ok: false, message: expect.stringContaining("Table rejects Button"),
  });
});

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

  it("requires a non-blank section title from literals, state and declared data", () => {
    const context = { catalog: { components: layoutContracts, actions: {} }, dataShape: { name: { type: "string" } } } as const;
    const section: UISpec = { schemaVersion: "1.2", root: { type: "Section", props: { title: " \t" } } };
    expect(validateSavedView(section, context)).toMatchObject({ ok: false, message: expect.stringContaining("root.props.title") });

    section.state = { name: "" };
    section.root = { type: "Section", bind: { title: "state.name" } };
    expect(validateSavedView(section, context)).toMatchObject({ ok: false, message: expect.stringContaining("root.bind.title") });

    section.root.bind!.title = "data.name";
    expect(validateSavedView(section, context)).toMatchObject({ ok: false, message: expect.stringContaining("root.bind.title") });
    expect(validateSavedView(section, {
      ...context, dataShape: { name: { type: "string", nonBlank: true } },
    })).toMatchObject({ ok: true });
  });

  const overflow: LayoutDiagnostic = {
    code: "HORIZONTAL_OVERFLOW", nodeId: "comparison", containerWidth: 300, actualWidth: 300, requiredWidth: 480,
  };

  it("returns the remaining layout diagnostics after one repair attempt", async () => {
    const model = vi.fn().mockResolvedValue(spec);
    const inspectLayout = vi.fn().mockResolvedValue([overflow]);
    await expect(createGenerator(model, { inspectLayout })(request)).resolves.toMatchObject({
      ok: false, code: "LAYOUT_ERROR", diagnostics: [overflow],
    });
    expect(model).toHaveBeenCalledTimes(2);
    expect(model).toHaveBeenNthCalledWith(1, request);
    expect(model).toHaveBeenNthCalledWith(2, request, { spec, diagnostics: [overflow] });
    expect(inspectLayout).toHaveBeenCalledTimes(2);
  });

  it("validates the repair before previewing it", async () => {
    const model = vi.fn().mockResolvedValueOnce(spec).mockResolvedValueOnce({ ...spec, root: { type: "Unregistered" } });
    const inspectLayout = vi.fn().mockReturnValue([overflow]);
    await expect(createGenerator(model, { inspectLayout })(request)).resolves.toMatchObject({ ok: false, code: "INVALID_SPEC" });
    expect(inspectLayout).toHaveBeenCalledExactlyOnceWith(spec);
  });

  it("reports a failed preview without asking the model to repair the renderer", async () => {
    const model = vi.fn().mockResolvedValue(spec);
    const inspectLayout = vi.fn().mockRejectedValue(new Error("Browser closed."));
    await expect(createGenerator(model, { inspectLayout })(request)).resolves.toEqual({
      ok: false, code: "LAYOUT_ERROR", message: "Could not inspect the view: Browser closed.",
    });
    expect(model).toHaveBeenCalledTimes(1);
  });

  it("validates generated views without a host restoration state", async () => {
    const invalid = structuredClone(spec);
    invalid.state = { query: 42 };
    const restoringValid = { ...request, state: { query: "restored draft" } } as GenerateRequest;
    expect(await createGenerator(async () => invalid)(restoringValid)).toMatchObject({
      ok: false, code: "INVALID_SPEC",
    });

    const restoringInvalid = { ...request, state: { query: 42 } } as GenerateRequest;
    expect(await createGenerator(async () => spec)(restoringInvalid)).toMatchObject({ ok: true });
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

describe("openSavedTool", () => {
  const catalog: Catalog = {
    version: "maintenance/2",
    compatibleVersions: ["maintenance/1"],
    components: {
      Panel: { acceptsChildren: true },
      NoteEditor: { props: { note: { type: "string", editable: true } } },
      Inspector: { props: { revision: { type: "string" } }, events: ["save"] },
    },
    actions: { "maintenance.saveInspection": {
      description: "Save an inspection.",
      args: { note: { type: "string" } },
    } },
  };
  const saved = {
    schemaVersion: "1.1",
    state: { note: "draft from v1" },
    root: {
      type: "Panel",
      children: [
        { type: "NoteEditor", bind: { note: "state.note" } },
        { type: "Inspector", props: { revision: "1" },
          on: { save: { action: "maintenance.recordInspection", args: { note: { from: "state.note" } } } } },
      ],
    },
  };
  const migration: SpecMigration = {
    from: "1.1",
    to: "1.2",
    migrate(spec) {
      const next = structuredClone(spec);
      next.schemaVersion = "1.2";
      next.id = "inspection";
      next.catalogVersion = "maintenance/1";
      next.root.children![1]!.on!.save!.action = "maintenance.saveInspection";
      return next;
    },
  };
  const request = { catalog, dataShape: {}, migrations: [migration] };

  it("opens an older saved tool through an explicit migration", () => {
    expect(openSavedTool([saved], request)).toMatchObject({
      ok: true,
      version: 0,
      recovered: false,
      applied: ["1.1->1.2"],
      attempts: [],
      spec: {
        schemaVersion: "1.2",
        id: "inspection",
        catalogVersion: "maintenance/1",
        state: { note: "draft from v1" },
      },
    });
  });

  it("uses the restored host state that mounting will apply", () => {
    const invalidDefault: UISpec = { ...structuredClone(saved), state: { note: 42 } };

    expect(openSavedTool([invalidDefault], { ...request, state: { note: "restored draft" } })).toMatchObject({
      ok: true,
      version: 0,
      recovered: false,
      attempts: [],
      applied: ["1.1->1.2"],
      spec: { state: { note: 42 } },
    });
  });

  it("rejects a restored draft that the runtime cannot clone", () => {
    const reactive = new Proxy({ note: "draft" }, {});
    const result = openSavedTool([saved], {
      ...request,
      state: { note: "restored draft", nested: reactive },
    });

    expect(result).toMatchObject({
      ok: false,
      code: "INCOMPATIBLE_SAVED_TOOL",
      attempts: [{ version: 0, code: "INVALID_SPEC", message: expect.stringContaining("state") }],
    });
  });

  it("rejects restored shared memory like the runtime", () => {
    const result = openSavedTool([saved], {
      ...request,
      state: { note: "restored draft", shared: new SharedArrayBuffer(4) },
    });

    expect(result).toMatchObject({
      ok: false,
      code: "INCOMPATIBLE_SAVED_TOOL",
      attempts: [{ version: 0, code: "INVALID_SPEC", message: expect.stringContaining("shared memory") }],
    });
  });

  it("falls back only when the saved state is invalid without a restored draft", () => {
    const invalidDefault: UISpec = { ...structuredClone(saved), state: { note: 42 } };

    expect(openSavedTool([invalidDefault, saved], request)).toMatchObject({
      ok: true,
      version: 1,
      recovered: true,
      attempts: [{ version: 0, code: "INVALID_SPEC", message: expect.stringContaining("state.note") }],
    });
  });

  it("recovers the newest version compatible with the current catalog", () => {
    const result = openSavedTool([
      { schemaVersion: "1.2", catalogVersion: "maintenance/3", root: { type: "Panel" } },
      { schemaVersion: "1.2", catalogVersion: "maintenance/2", root: { type: "MissingInspector" } },
      saved,
    ], request);

    expect(result).toMatchObject({
      ok: true, version: 2, recovered: true, applied: ["1.1->1.2"],
      attempts: [
        { version: 0, code: "MISSING_CAPABILITY" },
        { version: 1, code: "INVALID_SPEC", message: "root.type: unknown component MissingInspector." },
      ],
      spec: { state: { note: "draft from v1" } },
    });
  });

  it("reports every incompatible version without running host business work", () => {
    const result = openSavedTool([
      { schemaVersion: "1.2", catalogVersion: "maintenance/3", root: { type: "Panel" } },
      { schemaVersion: "1.2", catalogVersion: "maintenance/2", root: { type: "MissingInspector" } },
      saved,
    ], { catalog, dataShape: {} });

    expect(result).toEqual({
      ok: false,
      code: "INCOMPATIBLE_SAVED_TOOL",
      message: "No saved version is compatible with the current catalog (3 checked).",
      attempts: [
        { version: 0, code: "MISSING_CAPABILITY", message: "Unsupported catalog version maintenance/3." },
        { version: 1, code: "INVALID_SPEC", message: "root.type: unknown component MissingInspector." },
        { version: 2, code: "MIGRATION_REQUIRED", message: 'schemaVersion: No migration from schemaVersion "1.1" to "1.2".' },
      ],
    });
  });

  it("requires at least one stored version", () => {
    expect(openSavedTool([], request)).toEqual({
      ok: false,
      code: "INCOMPATIBLE_SAVED_TOOL",
      message: "A saved tool needs at least one stored version.",
      attempts: [],
    });
  });
});

it("checks every patch target and condition branch in its declared scope", () => {
  const catalog: Catalog = { actions: {}, components: { List: { acceptsChildren: true }, Button: {
    events: ["press"], props: { disabled: { type: "boolean" } },
  } } };
  const spec = (set: Record<string, string | { from: string }>, scope?: "view") => ({
    schemaVersion: "1.2", state: { selected: { name: "" } }, root: { type: "List", repeat: {
      from: "data.rows", key: "name", state: { name: "" }, template: { type: "Button",
        on: { press: { action: "state.patch", patch: { set, scope } } },
      },
    } },
  });
  const dataShape = { rows: { type: "array", items: { type: "object", properties: { name: { type: "string" } } } } } as const;
  const check = (input: unknown) => validateSavedView(input, { catalog, dataShape });
  expect(check(spec({ "state.selected": { from: "item" } }, "view")).ok).toBe(true);
  expect(check(spec({ "state.name": { from: "item.name" } })).ok).toBe(true);
  for (const invalid of [
    spec({}), spec({ "state.selected": { from: "item" } }), spec({ "state.name": { from: "item" } }),
    spec({ "state.selected.name": { from: "item.unknown" } }, "view"),
    spec({ "state.selected": { from: "item" }, "state.selected.name": "other" }, "view"),
  ]) expect(check(invalid).ok).toBe(false);
  for (const disabled of [{ any: [] }, { all: [{ from: "state.ready", equals: true }, { from: "state.missing", equals: true }] }]) {
    expect(check({ schemaVersion: "1.2", state: { ready: false }, root: { type: "Button", conditions: { disabled } } }).ok).toBe(false);
  }
});
