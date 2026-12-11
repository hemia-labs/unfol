import { describe, expect, it, vi } from "vitest";
import {
  createGenerator, createStarterCatalog, createViewEditor, inspectView, prepareGeneration, prepareViewEdit,
  validateSavedView, type DataCatalog, type GenerateRequest,
} from "./index";
import type { UISpec } from "@unfol/core";

const catalog = createStarterCatalog({
  components: { Custom: { props: { name: { type: "string", required: true } } } },
});
const dataCatalog = {
  fields: { inventory: { type: "array", description: "Stock on hand at each location." } },
  queries: {
    "inventory.totals": {
      description: "Sum stock by warehouse for the given product.",
      args: { product: { type: "string", nonBlank: true } },
      output: "totals",
      result: { type: "number" },
    },
  },
} satisfies DataCatalog;
const request: GenerateRequest = {
  prompt: "Show stock for product A", catalog, schemaVersion: "1.2", dataShape: {}, dataCatalog,
};
const initial: UISpec = {
  schemaVersion: "1.2", id: "inventory", state: { note: "" },
  root: { id: "root", type: "Stack", children: [
    { id: "totals", type: "Section", props: { title: "Totals" } },
    { id: "notes", type: "Section", props: { title: "Notes" }, children: [
      { id: "editor", type: "TextField", props: { label: "Note" }, bind: { value: "state.note" } },
    ] },
  ] },
};
const metric = { id: "metric", type: "Metric", props: { label: "Stock" }, bind: { value: "data.totals" } };
const view = { ...initial, root: { ...initial.root, children: [...initial.root.children!, metric] } };

describe("catalog-driven generation", () => {
  it("prepares catalog-specific generation and revision contracts", () => {
    const prepared = prepareGeneration(request);
    expect(prepared.prompt).toContain("Stock on hand at each location.");
    expect(prepared.prompt).toContain("inventory.totals");
    expect(prepared.schema.$defs.node).toHaveProperty("oneOf");
    expect(JSON.stringify(prepared.schema)).toContain('"type":{"const":"Custom"}');
    expect(prepareViewEdit({ ...request, spec: initial, baseRevision: 4 })).toMatchObject({
      prompt: expect.stringContaining("Current revision: 4"),
      schema: { properties: { baseRevision: { const: 4 }, operations: expect.any(Object) } },
    });
  });

  it("exports closed choices and rejects literals and data bindings outside them", () => {
    const variant = { type: "string", values: ["neutral", "warning"] } as const;
    const local = { ...request, catalog: createStarterCatalog({
      components: { Notice: { props: { variant: { ...variant, required: true } } } },
    }) };
    expect(prepareGeneration(local).schema.$defs.node.oneOf).toEqual(expect.arrayContaining([
      expect.objectContaining({ properties: expect.objectContaining({
        type: { const: "Notice" },
        props: expect.objectContaining({ properties: { variant: { type: "string", enum: variant.values } } }),
      }) }),
    ]));
    const literal = { ...initial, root: { id: "notice", type: "Notice", props: { variant: "danger" } } };
    expect(validateSavedView(literal, local)).toMatchObject({ ok: false, code: "INVALID_SPEC" });
    const bound = { ...literal, root: { id: "notice", type: "Notice", bind: { variant: "data.tone" } } };
    expect(validateSavedView(bound, { ...local, dataShape: { tone: { type: "string" } } })).toMatchObject({ ok: false });
    expect(validateSavedView(bound, { ...local, dataShape: { tone: { type: "string", values: ["warning"] } } })).toMatchObject({ ok: true });
  });

  it("rejects non-addressable generated views while legacy generation still accepts anonymous blocks", async () => {
    const legacyCatalog = { components: catalog.components, actions: catalog.actions };
    const candidates: [UISpec, string][] = [
      [{ ...initial, id: undefined }, "view ID"],
      [{ ...initial, root: { ...initial.root, id: undefined } }, "block needs an ID"],
      [{ ...initial, root: { ...initial.root, id: "editor" } }, "Duplicate block ID"],
    ];
    for (const [candidate, message] of candidates) {
      const generate = createGenerator(() => candidate);
      await expect(generate({ ...request, dataCatalog: { queries: {} } })).resolves.toMatchObject({
        ok: false, code: "INVALID_SPEC", message: expect.stringContaining(message),
      });
      await expect(generate({ ...request, catalog: legacyCatalog, dataCatalog: undefined })).resolves.toMatchObject({ ok: true });
    }
  });

  it("prepares starter-only requests and requires IDs for streams without an opted-in catalog", async () => {
    const complete = vi.fn(() => initial);
    await expect(createGenerator(complete)({ ...request, dataCatalog: undefined })).resolves.toMatchObject({ ok: true });
    expect(complete).toHaveBeenCalledWith(expect.any(Object), undefined, expect.objectContaining({ schema: expect.any(Object) }));
    const generate = createGenerator(async function* () { yield { ...initial, id: undefined }; });
    await expect(generate({
      ...request, catalog: { components: catalog.components, actions: catalog.actions }, dataCatalog: undefined,
    })).resolves.toMatchObject({ ok: false, code: "INVALID_SPEC", message: expect.stringContaining("view ID") });
  });

  it("runs only declared queries with validated inputs, and preserves source metadata", async () => {
    const stock = vi.fn(() => 23);
    const generate = createGenerator(async (_request, _repair, context) => {
      await expect(context!.runQuery("unregistered", {})).rejects.toThrow("unavailable");
      await expect(context!.runQuery("inventory.totals", { product: 4 })).rejects.toThrow("Invalid arguments");
      await expect(context!.runQuery("inventory.totals", { product: "A", extra: true })).rejects.toThrow("Invalid arguments");
      expect(stock).not.toHaveBeenCalled();
      await expect(context!.runQuery("inventory.totals", { product: "A" })).resolves.toEqual({ binding: "data.totals", value: 23 });
      return view;
    }, { queries: { "inventory.totals": stock } });
    const result = await generate(request);
    expect(stock).toHaveBeenCalledExactlyOnceWith({ product: "A" });
    expect(result).toMatchObject({ ok: true, data: { totals: 23 }, sources: [{ query: "inventory.totals", output: "totals" }] });
    if (!result.ok) return;
    expect(inspectView(result.spec, result.sources).at(-1)).toEqual({
      id: "metric", type: "Metric", path: "root.children[2]",
      links: [{ target: "value", route: "data.totals", query: "inventory.totals" }],
    });
  });

  it("rejects bindings to unexecuted queries and never publishes invalid results", async () => {
    const generate = createGenerator(async (_req, _repair, context) => {
      await expect(context!.runQuery("inventory.totals", { product: "A" })).rejects.toThrow("Invalid result");
      return view;
    }, { queries: { "inventory.totals": () => "a fabricated total" } });
    await expect(generate(request)).resolves.toMatchObject({ ok: false, code: "INVALID_SPEC", message: expect.stringContaining("data.totals") });
    await expect(createGenerator(() => view)(request)).resolves.toMatchObject({ ok: false, code: "MISSING_CAPABILITY" });
  });

  it("returns only declared fields from typed query results", async () => {
    const generate = createGenerator(async (_request, _repair, context) => {
      await expect(context!.runQuery("inventory.rows", {})).resolves.toEqual({
        binding: "data.rows", value: [{ available: 23 }],
      });
      return initial;
    }, { queries: { "inventory.rows": () => [{ available: 23, internalCost: 44 }] } });
    await expect(generate({
      ...request,
      dataCatalog: { queries: { "inventory.rows": {
        args: {}, output: "rows", description: "Stock available by row.",
        result: { type: "array", items: { type: "object", properties: { available: { type: "number" } } } },
      } } },
    })).resolves.toMatchObject({ ok: true, data: { rows: [{ available: 23 }] } });
  });

  it("publishes validated snapshots as the provider yields them and rejects an invalid final frame", async () => {
    const preview = vi.fn();
    const generate = createGenerator(async function* () {
      yield initial;
      expect(preview).toHaveBeenCalledExactlyOnceWith({ ok: true, spec: initial });
      yield view;
    }, { onPreview: preview });
    await expect(generate({ ...request, dataCatalog: undefined })).resolves.toMatchObject({ ok: false, code: "INVALID_SPEC" });
    expect(preview).toHaveBeenCalledTimes(1);
  });

  it("traces data and item aliases in a repeated row to the collection query", () => {
    const repeated = {
      ...initial, root: {
        type: "Stack", repeat: { from: "data.rows", key: "id", template: {
          id: "metric", type: "Metric", bind: { label: "item.label", value: "data.available" },
        } },
      },
    };
    const dataShape: GenerateRequest["dataShape"] = {
      available: { type: "boolean" },
      rows: { type: "array", items: { type: "object", properties: {
        id: { type: "string" }, label: { type: "string", nonBlank: true }, available: { type: "number" },
      } } },
    };
    expect(validateSavedView(repeated, { catalog, dataShape })).toMatchObject({ ok: true });
    expect(inspectView(repeated, [
      { output: "rows", query: "stockByRow" }, { output: "available", query: "warehouseOpen" },
    ])[1]?.links).toEqual([
      { target: "label", route: "item.label", query: "stockByRow" },
      { target: "value", route: "data.available", query: "stockByRow" },
    ]);
  });
});

describe("localized view editing", () => {
  it("applies a batch by ID, rejects stale requests, and undoes as a new revision", () => {
    const commit = vi.fn();
    const editor = createViewEditor(initial, commit);
    const edited = editor.apply({ baseRevision: 0, operations: [
      { op: "move", id: "editor", parentId: "totals" },
      { op: "add", parentId: "totals", beforeId: "editor", node: metric },
      { op: "replace", id: "editor", node: { type: "TextField", props: { label: "Follow-up" }, bind: { value: "state.note" } } },
    ] });
    expect(edited).toMatchObject({ ok: true, revision: 1 });
    expect(editor.spec.root.children![0]!.children).toMatchObject([metric, { id: "editor", props: { label: "Follow-up" } }]);
    expect(editor.apply({ baseRevision: 0, operations: [{ op: "move", id: "editor", parentId: "notes" }] })).toMatchObject({
      ok: false, diagnostic: { code: "STALE_REVISION" },
    });
    expect(editor.undo(1)).toEqual({ ok: true, revision: 2, spec: initial });
    expect(editor.canUndo).toBe(false);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("keeps the prior revision after invalid operations or host rejection", () => {
    const commit = vi.fn((spec: UISpec) => {
      const result = validateSavedView(spec, { catalog, dataShape: {} });
      if (!result.ok) throw new Error(result.message);
    });
    const editor = createViewEditor(initial, commit);
    expect(editor.apply({ baseRevision: 0, operations: [
      { op: "move", id: "editor", parentId: "totals" },
      { op: "move", id: "totals", parentId: "editor" },
    ] })).toMatchObject({ ok: false, diagnostic: { code: "INVALID_EDIT", operation: 1, nodeId: "totals" } });
    expect(commit).not.toHaveBeenCalled();
    expect(editor.apply({ baseRevision: 0, operations: [{ op: "add", parentId: "totals", node: metric }] })).toMatchObject({
      ok: false, diagnostic: { code: "REJECTED_SPEC", message: expect.stringContaining("data.totals") },
    });
    expect(editor.spec).toEqual(initial);
    expect(editor.revision).toBe(0);
    expect(editor.canUndo).toBe(false);
  });

  it("requires IDs for every new descendant and rejects collisions inside repeat templates", () => {
    const commit = vi.fn();
    const editor = createViewEditor(initial, commit);
    const anonymous = { id: "group", type: "Stack", children: [{ type: "Metric" }] };
    const duplicate = { id: "group", type: "Stack", repeat: { from: "data.rows", key: "id", template: { type: "TextField", id: "editor" } } };
    for (const [node, message] of [[anonymous, "block needs an ID"], [duplicate, "Duplicate block ID"]] as const) {
      expect(editor.apply({ baseRevision: 0, operations: [{ op: "add", parentId: "totals", node }] })).toMatchObject({
        ok: false, diagnostic: { code: "INVALID_EDIT", message: expect.stringContaining(message) },
      });
    }
    expect(editor.apply({ baseRevision: 0, operations: [{ op: "replace", id: "editor", node: { ...anonymous, id: undefined } }] })).toMatchObject({
      ok: false, diagnostic: { code: "INVALID_EDIT", message: expect.stringContaining("block needs an ID") },
    });
    expect(commit).not.toHaveBeenCalled();
  });
});


it("advertises view reads and validates their bindings without running generation tools", async () => {
  const query = { ...dataCatalog.queries["inventory.totals"], initial: 0 };
  const live = { ...request, dataCatalog: undefined, catalog: { ...catalog, queries: { stock: query } } };
  const spec = { ...view, queries: [{ query: "stock", args: { product: { from: "state.note" } } }],
    state: { note: "part" } };
  expect(prepareGeneration(live).schema.oneOf[0]).toHaveProperty("properties.queries");
  expect(await createGenerator(() => spec)(live)).toMatchObject({ ok: true, spec: { queries: spec.queries } });
  expect(validateSavedView(spec, live)).toMatchObject({ ok: true });
  for (const args of [{ product: { from: "item.id" } }, { product: { from: "state.missing" } }, { product: 123 }, {}]) {
    expect(validateSavedView({ ...spec, queries: [{ query: "stock", args }] }, live)).toMatchObject({
      ok: false, message: expect.stringContaining("queries[0].args"),
    });
  }
  expect(validateSavedView({ ...spec, queries: [{ query: "unregistered" }] }, live)).toMatchObject({ ok: false });
  expect(validateSavedView({ ...spec, queries: [...spec.queries, ...spec.queries] }, live)).toMatchObject({ ok: false });
  expect(validateSavedView(spec, { ...live, dataShape: { totalsStatus: { type: "string" } } })).toMatchObject({ ok: false });
  expect(validateSavedView({ ...spec, schemaVersion: "1.1" }, live)).toMatchObject({ ok: false });
});
