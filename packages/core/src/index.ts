import * as v from "valibot";
import type { CatalogVersion } from "./catalog";

export { allowsEventAction, catalogEntry, matchesShape, recordsHaveFields,
  type ActionContract, type Catalog, type CatalogVersion, type ComponentContract, type FieldConstraint, type PropContract, type Shape,
} from "./catalog";

export { bindingPath, fieldTarget, fieldValue, replaceField, type BindingPath } from "./bindings";

export const SUPPORTED_SCHEMA_VERSION = "1.2";

const MAX_SPEC_DEPTH = 64;
const MAX_SPEC_VALUES = 50_000;
const MAX_SPEC_CHARACTERS = 1_000_000;
const objectConstructor = Function.prototype.toString.call(Object);

export type UIAction = {
  status?: string;
  action: string;
  args?: Record<string, { from: string }>;
};

export type Condition = { from: string; equals: string | number | boolean; negate?: boolean };

export type UINode = {
  id?: string;
  conditions?: Record<string, Condition>;
  type: string;
  props?: Record<string, unknown>;
  bind?: Record<string, string>;
  on?: Record<string, UIAction>;
  children?: UINode[];
  repeat?: UIRepeat;
};

/** Append one instance of the template per record, with fresh local state for each key. */
export type UIRepeat = {
  from: string;
  key: string;
  state?: Record<string, unknown>;
  template: UINode;
};

export function acceptsCatalog(version: string | undefined, catalog?: CatalogVersion): boolean {
  return !version || version === catalog?.version || !!catalog?.compatibleVersions?.includes(version);
}

export type UISpec = {
  catalogVersion?: string;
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

export function missingRequiredProp(node: UINode, declared?: Readonly<Record<string, { required?: boolean }>>): string | undefined {
  for (const [name, contract] of Object.entries(declared ?? {})) {
    if (contract.required && ![node.props, node.bind, node.conditions].some(props => props && Object.hasOwn(props, name))) return name;
  }
}

function documentSchema(collections: boolean, composable = false) {
  const route = composable ? v.string() : v.pipe(v.string(), v.check(
    path => !path.startsWith("item.") && path.indexOf(".", path.indexOf(".") + 1) === -1,
    "Nested bindings require schema 1.2.",
  ));
  const ActionSchema = v.object({
    status: v.optional(composable ? v.pipe(v.string(), v.regex(/^[^.]+$/)) : v.never()),
    action: v.string(),
    args: v.optional(v.record(v.string(), v.object({ from: route }))),
  });
  const node: v.GenericSchema<UINode> = v.object({
    id: v.optional(composable ? v.pipe(v.string(), v.minLength(1)) : v.never()),
    type: v.string(),
    props: v.optional(v.record(v.string(), v.unknown())),
    conditions: v.optional(composable ? v.record(v.string(), v.object({
      from: route, equals: v.union([v.string(), v.number(), v.boolean()]), negate: v.optional(v.boolean()),
    })) : v.never()),
    bind: v.optional(v.record(v.string(), route)),
    on: v.optional(v.record(v.string(), ActionSchema)),
    children: v.optional(v.array(v.lazy(() => node))),
    repeat: v.optional(collections ? v.object({
      from: v.pipe(v.string(), v.regex(composable ? /^(data|item)(\.[^.]+)+$/ : /^data\.[^.]+$/)),
      key: v.pipe(v.string(), v.minLength(1)),
      state: v.optional(v.record(v.string(), v.unknown())),
      template: v.lazy(() => node),
    }) : v.never()),
  });
  return v.object({
    schemaVersion: v.string(),
    catalogVersion: v.optional(composable ? v.pipe(v.string(), v.minLength(1)) : v.never()),
    id: v.optional(v.string()),
    state: v.optional(v.record(v.string(), v.unknown())),
    root: node,
  });
}

const legacySchema = documentSchema(false);
const collectionSchema = documentSchema(true);
const currentSchema = documentSchema(true, true);

/** Validates a UI spec. The schema version check lives only here. */
export function validateSpec(input: unknown): ValidateResult {
  if (typeof input !== "object" || input === null) {
    return fail("", undefined, "A UI spec must be an object.");
  }
  try {
    return validateDocument(input);
  } catch {
    return fail("", undefined, "The spec could not be read.");
  }
}

function validateDocument(input: object): ValidateResult {
  const schemaVersion = Object.getOwnPropertyDescriptor(input, "schemaVersion")?.value;
  if (typeof schemaVersion !== "string") {
    return fail("schemaVersion", undefined, 'The spec must declare a string "schemaVersion".');
  }

  const problem = checkDocument(input);
  if (problem) return fail("", problem.reference, problem.message);

  if (schemaVersion !== "1.0" && schemaVersion !== "1.1" && schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    return {
      ok: false,
      diagnostic: {
        code: "UNSUPPORTED_SCHEMA_VERSION",
        path: "schemaVersion",
        reference: schemaVersion,
        message: `Unsupported schemaVersion "${schemaVersion}". Unfol supports "1.0", "1.1" and "${SUPPORTED_SCHEMA_VERSION}".`,
      },
    };
  }

  const result = v.safeParse(schemaVersion === "1.0" ? legacySchema : schemaVersion === "1.1" ? collectionSchema : currentSchema, input, { abortEarly: true });
  if (!result.success) {
    const issue = result.issues[0]!;
    const path = issue.path
      ?.map((item) => (typeof item.key === "number" ? `[${item.key}]` : `.${String(item.key)}`))
      .join("")
      .replace(/^\./, "");
    return fail(path ?? "", undefined, issue.message);
  }

  if (schemaVersion === "1.2") {
    const duplicate = duplicateNodeId(result.output.root, "root");
    if (duplicate) return fail(duplicate, undefined, "Sibling node IDs must be unique.");
  }
  return { ok: true, spec: result.output };
}

function duplicateNodeId(node: UINode, path: string): string | undefined {
  const seen = new Set<string>();
  for (const [index, child] of (node.children ?? []).entries()) {
    const childPath = `${path}.children[${index}]`;
    if (child.id && seen.has(child.id)) return `${childPath}.id`;
    if (child.id) seen.add(child.id);
    const duplicate = duplicateNodeId(child, childPath);
    if (duplicate) return duplicate;
  }
  if (node.repeat) return duplicateNodeId(node.repeat.template, `${path}.repeat.template`);
}

function checkDocument(input: object): Pick<Diagnostic, "reference" | "message"> | undefined {
  const pending: { value: unknown; depth: number; literal: boolean }[] = [{ value: input, depth: 0, literal: false }];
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
  const invalidValue = {
    reference: "json",
    message: "A UI spec must contain only JSON values, with finite numbers and plain objects.",
  };

  while (pending.length > 0) {
    const { value, depth, literal } = pending.pop()!;
    if (depth > MAX_SPEC_DEPTH) {
      return { reference: "depth", message: `A UI spec can be at most ${MAX_SPEC_DEPTH} levels deep.` };
    }

    if (typeof value === "string") {
      characters += value.length;
      if (characters > MAX_SPEC_CHARACTERS) return characterLimit;
    } else if (typeof value === "number") {
      if (!Number.isFinite(value)) return invalidValue;
    } else if (value === null || typeof value === "boolean") {
      continue;
    } else if (Array.isArray(value)) {
      values += value.length;
      if (values > MAX_SPEC_VALUES) return valueLimit;
      if ("toJSON" in value || Reflect.ownKeys(value).length !== value.length + 1) return invalidValue;
      for (let index = 0; index < value.length; index += 1) {
        const field = Object.getOwnPropertyDescriptor(value, String(index));
        if (!field || !("value" in field)) return invalidValue;
        pending.push({ value: field.value, depth: depth + 1, literal });
      }
    } else if (typeof value === "object") {
      if (!isPlainObject(value)) return invalidValue;
      const keys = Reflect.ownKeys(value);
      values += keys.length;
      if (values > MAX_SPEC_VALUES) return valueLimit;
      for (const key of keys) {
        if (typeof key !== "string") return invalidValue;
        characters += key.length;
        if (characters > MAX_SPEC_CHARACTERS) return characterLimit;
        const field = Object.getOwnPropertyDescriptor(value, key);
        if (!field?.enumerable || !("value" in field)) return invalidValue;
        // Explicitly undefined schema fields are optional, but literal data must round-trip.
        if (!literal && field.value === undefined) continue;
        pending.push({ value: field.value, depth: depth + 1, literal: literal || key === "state" || key === "props" });
      }
    } else {
      return invalidValue;
    }
  }
}

export function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  if (prototype === null || prototype === Object.prototype) return true;
  // A document parsed in an iframe has its own Object.prototype.
  if (Object.getPrototypeOf(prototype) !== null) return false;
  const constructor = Object.getOwnPropertyDescriptor(prototype, "constructor")?.value;
  return typeof constructor === "function" && constructor.prototype === prototype
    && Function.prototype.toString.call(constructor) === objectConstructor;
}

function fail(path: string, reference: string | undefined, message: string): ValidateResult {
  return { ok: false, diagnostic: { code: "INVALID_SPEC", path, reference, message } };
}
