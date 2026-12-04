import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { validateSpec } from "./index";

const spec = {
  schemaVersion: "1.0",
  root: { type: "Heading", props: { text: "My orders" } },
};

describe("validateSpec", () => {
  it("accepts the minimal spec", () => {
    expect(validateSpec(spec)).toEqual({ ok: true, spec });
  });

  it("reports an unsupported schemaVersion with its path and reference", () => {
    const result = validateSpec({ ...spec, schemaVersion: "9.9" });

    expect(result).toEqual({
      ok: false,
      diagnostic: {
        code: "UNSUPPORTED_SCHEMA_VERSION",
        path: "schemaVersion",
        reference: "9.9",
        message: expect.any(String),
      },
    });
  });

  it("rejects a malformed root", () => {
    const result = validateSpec({ schemaVersion: "1.0", root: { props: {} } });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.code).toBe("INVALID_SPEC");
  });

  it.each([
    ["a function", () => {}],
    ["an out-of-range JSON number", JSON.parse("1e999")],
    ["NaN", Number.NaN],
    ["a bigint", 1n],
    ["a date", new Date(0)],
    ["an undefined entry", undefined],
    ["a sparse array", Array(1)],
  ])("rejects %s in literal state or props", (_, value) => {
    expect(validateSpec({ ...spec, state: { nested: { value } } })).toMatchObject({
      ok: false, diagnostic: { code: "INVALID_SPEC", reference: "json" },
    });
    expect(validateSpec({ ...spec, root: { ...spec.root, props: { value } } })).toMatchObject({
      ok: false, diagnostic: { code: "INVALID_SPEC", reference: "json" },
    });
  });

  it("rejects accessors without reading them", () => {
    const state = { get value() { throw new Error("Spec validation executed an accessor"); } };
    expect(validateSpec({ ...spec, state })).toMatchObject({
      ok: false, diagnostic: { code: "INVALID_SPEC", reference: "json" },
    });
  });

  it("reports an invalid spec when reading its version, nested fields or parsed values throws", () => {
    const unreadable = () => { throw new Error("Cannot inspect input"); };
    const inputs = [
      new Proxy(spec, { getOwnPropertyDescriptor: unreadable }),
      { ...spec, state: new Proxy({}, { ownKeys: unreadable }) },
      new Proxy(spec, { get: unreadable }),
    ];
    for (const input of inputs) {
      expect(validateSpec(input)).toMatchObject({ ok: false, diagnostic: { code: "INVALID_SPEC", path: "" } });
    }
  });

  it("preserves JSON literals and accepts omitted optional fields", () => {
    const state = { values: [0, false, null, { text: "A-17" }] };
    const input = { ...spec, state, id: undefined };
    const validated = validateSpec(input);
    expect(validated.ok).toBe(true);
    expect(JSON.parse(JSON.stringify(validated.ok && validated.spec))).toEqual({ ...spec, state });
  });

  it("accepts plain JSON objects from another realm", () => {
    const input = runInNewContext("({ schemaVersion: '1.0', root: { type: 'Heading' }, state: { value: { text: 'A-17' } } })");
    expect(validateSpec(input)).toMatchObject({ ok: true, spec: { state: { value: { text: "A-17" } } } });
  });

  it("accepts the depth limit and rejects deeper values before parsing the spec", () => {
    const nested = (levels: number) =>
      Array.from({ length: levels }).reduce<unknown>((value) => [value], "value");

    expect(validateSpec({ ...spec, state: { value: nested(62) } }).ok).toBe(true);
    expect(validateSpec({ ...spec, state: { value: nested(63) } })).toMatchObject({
      ok: false,
      diagnostic: { code: "INVALID_SPEC", reference: "depth" },
    });
  });

  it("limits the number of values and the total length of text", () => {
    expect(validateSpec({ ...spec, state: { values: Array(49_990).fill(0) } }).ok).toBe(true);
    expect(validateSpec({ ...spec, state: { values: Array(50_000).fill(0) } })).toMatchObject({
      ok: false,
      diagnostic: { code: "INVALID_SPEC", reference: "values" },
    });
    expect(validateSpec({ ...spec, state: { a: "x".repeat(600_000), b: "y".repeat(500_000) } })).toMatchObject({
      ok: false,
      diagnostic: { code: "INVALID_SPEC", reference: "characters" },
    });
  });
});

describe("schema 1.1 collections", () => {
  const repeat = { from: "data.tasks", key: "uid", state: { text: "" }, template: { type: "Field" } };
  const collection = { schemaVersion: "1.1", root: { type: "Group", repeat } };

  it("round-trips a declarative collection and keeps version 1.0 documents readable", () => {
    expect(validateSpec(collection)).toEqual({ ok: true, spec: collection });
    expect(validateSpec(spec).ok).toBe(true);
    expect(validateSpec({ ...collection, schemaVersion: "1.0" })).toMatchObject({ ok: false, diagnostic: { path: "root.repeat" } });
  });

  it.each([{ from: "state.tasks" }, { from: "data.tasks.subset" }, { key: "" }, { template: {} }])("rejects malformed collections", (change) => {
    expect(validateSpec({ ...collection, root: { ...collection.root, repeat: { ...repeat, ...change } } }).ok).toBe(false);
  });
});

it("rejects duplicate sibling identities before mounting a revision", () => {
  const input = { schemaVersion: "1.2", root: { type: "Group", children: [
    { type: "Label", id: "customer" }, { type: "Field", id: "customer" },
  ] } };
  expect(validateSpec(input)).toMatchObject({ ok: false, diagnostic: { path: "root.children[1].id" } });
});
