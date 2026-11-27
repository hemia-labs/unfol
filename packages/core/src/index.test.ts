import { describe, expect, it } from "vitest";
import { validateSpec } from "./index";

const spec = {
  schemaVersion: "1.0",
  root: { type: "Heading", props: { text: "Mis pedidos" } },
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
