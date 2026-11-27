import * as v from "valibot";

export const SUPPORTED_SCHEMA_VERSION = "1.0";

const MAX_SPEC_DEPTH = 64;
const MAX_SPEC_VALUES = 50_000;
const MAX_SPEC_CHARACTERS = 1_000_000;

export type UIAction = {
  action: string;
  args?: Record<string, { from: string }>;
};

export type UINode = {
  type: string;
  props?: Record<string, unknown>;
  bind?: Record<string, string>;
  on?: Record<string, UIAction>;
  children?: UINode[];
};

export type UISpec = {
  schemaVersion: string;
  id?: string;
  state?: Record<string, unknown>;
  root: UINode;
};

export type DiagnosticCode = "UNSUPPORTED_SCHEMA_VERSION" | "INVALID_SPEC";

export type Diagnostic = {
  code: DiagnosticCode;
  path: string;
  reference?: string;
  message: string;
};

export type ValidateResult =
  | { ok: true; spec: UISpec }
  | { ok: false; diagnostic: Diagnostic };

const ActionSchema = v.object({
  action: v.string(),
  args: v.optional(v.record(v.string(), v.object({ from: v.string() }))),
});

const NodeSchema: v.GenericSchema<UINode> = v.object({
  type: v.string(),
  props: v.optional(v.record(v.string(), v.unknown())),
  bind: v.optional(v.record(v.string(), v.string())),
  on: v.optional(v.record(v.string(), ActionSchema)),
  children: v.optional(v.array(v.lazy(() => NodeSchema))),
});

const SpecSchema = v.object({
  schemaVersion: v.string(),
  id: v.optional(v.string()),
  state: v.optional(v.record(v.string(), v.unknown())),
  root: NodeSchema,
});

/** Validates a UI spec. The schema version check lives only here. */
export function validateSpec(input: unknown): ValidateResult {
  if (typeof input !== "object" || input === null) {
    return fail("", undefined, "A UI spec must be an object.");
  }

  const schemaVersion = (input as Record<string, unknown>).schemaVersion;
  if (typeof schemaVersion !== "string") {
    return fail("schemaVersion", undefined, 'The spec must declare a string "schemaVersion".');
  }

  const limit = checkSpecSize(input);
  if (limit) return fail("", limit.reference, limit.message);

  if (schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    return {
      ok: false,
      diagnostic: {
        code: "UNSUPPORTED_SCHEMA_VERSION",
        path: "schemaVersion",
        reference: schemaVersion,
        message: `Unsupported schemaVersion "${schemaVersion}". Unfol supports "${SUPPORTED_SCHEMA_VERSION}".`,
      },
    };
  }

  const result = v.safeParse(SpecSchema, input, { abortEarly: true });
  if (!result.success) {
    const issue = result.issues[0]!;
    const path = issue.path
      ?.map((item) => (typeof item.key === "number" ? `[${item.key}]` : `.${String(item.key)}`))
      .join("")
      .replace(/^\./, "");
    return fail(path ?? "", undefined, issue.message);
  }

  return { ok: true, spec: result.output };
}

function checkSpecSize(input: object): Pick<Diagnostic, "reference" | "message"> | undefined {
  const pending: { value: unknown; depth: number }[] = [{ value: input, depth: 0 }];
  let values = 1;
  let characters = 0;

  const valueLimit = {
    reference: "values",
    message: `A UI spec can contain at most ${MAX_SPEC_VALUES} JSON values.`,
  };
  const characterLimit = {
    reference: "characters",
    message: `The keys and strings of a UI spec can contain at most ${MAX_SPEC_CHARACTERS} characters in total.`,
  };

  while (pending.length > 0) {
    const { value, depth } = pending.pop()!;
    if (depth > MAX_SPEC_DEPTH) {
      return { reference: "depth", message: `A UI spec can be at most ${MAX_SPEC_DEPTH} levels deep.` };
    }

    if (typeof value === "string") {
      characters += value.length;
      if (characters > MAX_SPEC_CHARACTERS) return characterLimit;
    } else if (Array.isArray(value)) {
      values += value.length;
      if (values > MAX_SPEC_VALUES) return valueLimit;
      for (let index = 0; index < value.length; index += 1) {
        pending.push({ value: value[index], depth: depth + 1 });
      }
    } else if (typeof value === "object" && value !== null) {
      const record = value as Record<string, unknown>;
      for (const key in record) {
        if (!Object.hasOwn(record, key)) continue;
        values += 1;
        characters += key.length;
        if (values > MAX_SPEC_VALUES) return valueLimit;
        if (characters > MAX_SPEC_CHARACTERS) return characterLimit;
        pending.push({ value: record[key], depth: depth + 1 });
      }
    }
  }
}

function fail(path: string, reference: string | undefined, message: string): ValidateResult {
  return { ok: false, diagnostic: { code: "INVALID_SPEC", path, reference, message } };
}
