import * as v from "valibot";
import type { CatalogVersion } from "./catalog";
import type { CollectionQuery, QueryOperand } from "./collection-query";

export { allowsEventAction, catalogEntry, matchesShape, missingRequiredSource, recordFieldNames, recordsHaveFields, rejectsChild,
  type ActionContract, type Catalog, type CatalogVersion, type ComponentContract, type FieldConstraint, type PropContract, type RequiredSource, type Shape,
} from "./catalog";

export { layoutContracts, layoutGuidance, type LayoutDiagnostic } from "./layout";
export { createStarterCatalog, starterContracts } from "./starter";
export { assertEditableIds, createViewEditor, type EditResult, type EditDiagnostic, type ViewChange, type ViewEdit } from "./view-editor";
export { bindingPath, fieldTarget, fieldValue, replaceField, type BindingPath } from "./bindings";
export { snapshotState } from "./snapshot";

export { createQueryHost, planViewQueries, declaredValue, type QueryContract, type ViewQueryContract, type ViewQueryCatalog, type ViewQueryHandlers, type ViewQueries, type ViewQueryFactory } from "./queries";
export type { CollectionCatalog, CollectionQuery, CollectionQueryExecutor, DataCollection, ResolvedCollectionQuery } from "./collection-query";
export { executeInMemoryQuery } from "./in-memory-query";

export const SUPPORTED_SCHEMA_VERSION = "1.2";

const MAX_SPEC_DEPTH = 64;
const MAX_SPEC_VALUES = 50_000;
const MAX_SPEC_CHARACTERS = 1_000_000;
const objectConstructor = Function.prototype.toString.call(Object);

export type UIAction = {
  status?: string;
  action: string;
  patch?: StatePatch;
  args?: Record<string, { from: string }>;
  setState?: { path: string; value: string | number | boolean };
};
export { localStateTarget } from "./bindings";

export type Scalar = string | number | boolean;
export type StatePatch = { scope?: "view"; set: Record<string, Scalar | { from: string }> };
export type Comparison = { from: string; equals: Scalar; negate?: boolean };
export type Condition = Comparison | { all: Condition[] } | { any: Condition[] };
export { statePatchWrites, type StateWrite } from "./bindings";

export function foldCondition<T>(condition: Condition, compare: (term: Comparison) => T, group: (op: "all" | "any", terms: T[]) => T): T {
  if ("from" in condition) return compare(condition);
  const op = "all" in condition ? "all" : "any";
  const terms = "all" in condition ? condition.all : condition.any;
  return group(op, terms.map(term => foldCondition(term, compare, group)));
}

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

export type ViewQuery = { query: string; args?: Record<string, QueryOperand> } | CollectionQuery;

export type UISpec = {
  queries?: ViewQuery[];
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

export type MigrationDiagnosticCode = DiagnosticCode | "MIGRATION_REQUIRED" | "MIGRATION_FAILED";

export type MigrationDiagnostic = Omit<Diagnostic, "code"> & { code: MigrationDiagnosticCode };

export type ValidateResult =
  | { ok: true; spec: UISpec }
  | { ok: false; diagnostic: Diagnostic };

/** One explicit, host-owned upgrade step between saved schema versions. */
export type SpecMigration = {
  from: string;
  to: string;
  /**
   * Return the migrated spec synchronously. The result must declare `to` as
   * its `schemaVersion`. Each call receives a deep copy of the saved version.
   */
  migrate(spec: UISpec): UISpec;
};

export type MigrationResult =
  | { ok: true; spec: UISpec; applied: readonly string[] }
  | { ok: false; diagnostic: MigrationDiagnostic };

export function missingRequiredProp(node: UINode, declared?: Readonly<Record<string, { required?: boolean }>>): string | undefined {
  for (const [name, contract] of Object.entries(declared ?? {})) {
    if (contract.required && ![node.props, node.bind, node.conditions].some(props => props && Object.hasOwn(props, name))) return name;
  }
}

const text = v.custom<string>(value => typeof value === "string", "Expected a string.");
function checkedText(check: (value: string) => boolean, message: string) {
  return v.custom<string>(value => typeof value === "string" && check(value), message);
}
const nonempty = checkedText(value => value.length > 0, "Expected a nonempty string.");
const unsupported = v.custom<never>(() => false, "Unsupported in this schema version.");
const fields = v.record(text, v.custom<unknown>(() => true));

function documentSchema(collections: boolean, composable = false) {
  const route = composable ? text : checkedText(
    path => !path.startsWith("item.") && path.indexOf(".", path.indexOf(".") + 1) === -1,
    "Nested bindings require schema 1.2.",
  );
  const scalar = v.custom<Scalar>(value => typeof value === "string" || typeof value === "number" || typeof value === "boolean", "Expected a string, number or boolean.");
  const children = v.array(v.lazy((): v.GenericSchema<Condition> => condition));
  const terms = v.lazy(value => Array.isArray(value) && value.length === 0 ? unsupported : children);
  const comparison = v.object({ from: route, equals: scalar, negate: v.optional(v.custom<boolean>(value => typeof value === "boolean", "Expected a boolean.")) });
  const all = v.strictObject({ all: terms });
  const any = v.strictObject({ any: terms });
  const condition: v.GenericSchema<Condition> = v.lazy(value => {
    if (value && typeof value === "object") {
      if (Object.hasOwn(value, "all")) return all;
      if (Object.hasOwn(value, "any")) return any;
    }
    return comparison;
  });
  const from = v.strictObject({ from: route });
  const operand = v.lazy(value => typeof value === "object" ? from : scalar);
  const choice = <T extends string>(...options: T[]) =>
    v.custom<T>(value => options.includes(value as T), `Expected one of: ${options.join(", ")}.`);
  const projection = { field: nonempty, as: v.optional(nonempty) };
  const sum = v.strictObject({ op: choice("sum"), field: nonempty, as: nonempty });
  const count = v.strictObject({ op: choice("count"), as: nonempty });
  const registered = v.strictObject({ query: nonempty, args: v.optional(v.record(text, operand)) });
  const collectionQuery = v.strictObject({
    name: nonempty,
    collection: nonempty,
    filters: v.optional(v.array(v.strictObject({
      field: nonempty, op: choice("eq", "ne", "gt", "gte", "lt", "lte"), value: operand,
    }))),
    groupBy: v.optional(v.array(v.strictObject(projection))),
    measures: v.optional(v.array(v.lazy(value => ownsValue(value, "op") === "count" ? count : sum))),
    orderBy: v.optional(v.array(v.strictObject({ field: nonempty, direction: choice("asc", "desc") }))),
    limit: v.optional(v.custom<number>(value => Number.isSafeInteger(value) && (value as number) > 0, "Expected a positive integer.")),
  });
  const query: v.GenericSchema<ViewQuery> = v.lazy(value =>
    value && typeof value === "object" && Object.hasOwn(value, "collection") ? collectionQuery : registered);
  const collectionRoute = composable ? /^(data|item)(\.[^.]+)+$/ : /^data\.[^.]+$/;
  const ActionSchema = v.object({
    status: v.optional(composable ? checkedText(name => name.length > 0 && !name.includes("."), "Expected a state key.") : unsupported),
    action: text,
    args: v.optional(v.record(text, v.object({ from: route }))),
    patch: v.optional(composable ? v.strictObject({
      scope: v.optional(v.custom<"view">(scope => scope === "view")),
      set: v.record(text, operand),
    }) : unsupported),
    setState: v.optional(composable ? v.strictObject({
      path: text, value: scalar,
    }) : unsupported),
  });
  const node: v.GenericSchema<UINode> = v.object({
    id: v.optional(composable ? nonempty : unsupported),
    type: text,
    props: v.optional(fields),
    conditions: v.optional(composable ? v.record(text, condition) : unsupported),
    bind: v.optional(v.record(text, route)),
    on: v.optional(v.record(text, ActionSchema)),
    children: v.optional(v.array(v.lazy(() => node))),
    repeat: v.optional(collections ? v.object({
      from: checkedText(path => collectionRoute.test(path), "Expected a collection path."),
      key: nonempty,
      state: v.optional(fields),
      template: v.lazy(() => node),
    }) : unsupported),
  });
  return v.object({
    queries: v.optional(composable ? v.array(query) : unsupported),
    schemaVersion: text,
    catalogVersion: v.optional(composable ? nonempty : unsupported),
    id: v.optional(text),
    state: v.optional(fields),
    root: node,
  });
}

function ownsValue(value: unknown, key: string): unknown {
  return value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
}

const versions = new Map([
  ["1.0", documentSchema(false)],
  ["1.1", documentSchema(true)],
  [SUPPORTED_SCHEMA_VERSION, documentSchema(true, true)],
]);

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

  const schema = versions.get(schemaVersion);
  if (!schema) {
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

  const result = v.safeParse(schema, input, { abortEarly: true });
  if (!result.success) {
    const issue = result.issues[0]!;
    const path = issue.path
      ?.map((item) => (typeof item.key === "number" ? `[${item.key}]` : `.${String(item.key)}`))
      .join("")
      .replace(/^\./, "");
    return fail(path ?? "", undefined, issue.message);
  }

  if (schemaVersion === "1.2") {
    const problem = checkNode(result.output.root, "root");
    if (problem) return problem;
  }
  return { ok: true, spec: result.output };
}

/**
 * Applies explicit host migrations until the saved spec reaches `to`.
 * Migrations run synchronously and are selected by their declared `from`.
 */
export function migrateSpec(input: unknown, options: {
  to: string;
  migrations?: readonly SpecMigration[];
}): MigrationResult {
  const saved = validateSpec(input);
  if (!saved.ok) return saved;
  if (!versions.has(options.to)) {
    return migrationFailure("UNSUPPORTED_SCHEMA_VERSION", "schemaVersion", options.to,
      `Unsupported target schemaVersion "${options.to}".`);
  }

  let spec = saved.spec;
  const applied: string[] = [];
  // Each supported version can appear once, so a migration loop is a host error.
  const visited = new Set([spec.schemaVersion]);
  while (spec.schemaVersion !== options.to) {
    const from = spec.schemaVersion;
    const step = options.migrations?.find(migration => migration.from === from);
    if (!step) {
      return migrationFailure("MIGRATION_REQUIRED", "schemaVersion", from,
        `No migration from schemaVersion "${from}" to "${options.to}".`);
    }
    if (step.to === from || visited.has(step.to)) {
      return migrationFailure("MIGRATION_FAILED", "schemaVersion", `${from}->${step.to}`,
        `Migration from schemaVersion "${from}" to "${step.to}" is circular.`);
    }

    const reference = `${from}->${step.to}`;
    let output: UISpec;
    try {
      // A failed migration must not leak edits into the stored version or a
      // sibling version that shares nested values with it.
      output = step.migrate(structuredClone(spec));
    } catch (error) {
      return migrationFailure("MIGRATION_FAILED", "schemaVersion", reference,
        `Migration ${reference} failed: ${errorText(error)}.`);
    }
    if (isPromise(output)) {
      // An async migration is a host error. Consume the rejection so it cannot
      // terminate the process after the caller has already opened a fallback.
      suppressRejection(output);
      return migrationFailure("MIGRATION_FAILED", "schemaVersion", reference,
        `Migration ${reference} must return the migrated spec synchronously.`);
    }
    const version = declaredVersion(output);
    if (version !== step.to) {
      return migrationFailure("MIGRATION_FAILED", "schemaVersion", reference,
        `Migration ${reference} returned ${version === undefined ? "no schemaVersion" : typeof version === "string" ? `schemaVersion "${version}"` : "a non-string schemaVersion"} instead of "${step.to}".`);
    }

    const next = validateSpec(output);
    if (!next.ok) {
      const location = next.diagnostic.path ? `${next.diagnostic.path}: ` : "";
      return migrationFailure("MIGRATION_FAILED", next.diagnostic.path, reference,
        `Migration ${reference} produced an invalid spec: ${location}${next.diagnostic.message}`);
    }
    visited.add(step.to);
    applied.push(reference);
    spec = next.spec;
  }
  return { ok: true, spec, applied };
}

function migrationFailure(code: MigrationDiagnosticCode, path: string, reference: string, message: string): MigrationResult {
  return { ok: false, diagnostic: { code, path, reference, message } };
}

function declaredVersion(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  try {
    return Object.getOwnPropertyDescriptor(value, "schemaVersion")?.value;
  } catch {
    return undefined;
  }
}

function isPromise(value: unknown): value is Promise<unknown> {
  // Avoid reading a host-provided `then` getter. Native promises expose the
  // brand as a data descriptor on their prototype chain, including subclasses
  // and promises created in another realm.
  if (typeof value !== "object" || value === null) return false;
  try {
    if (value instanceof Promise) return true;
    const seen = new Set<object>();
    for (let prototype: object | null = Object.getPrototypeOf(value); prototype && !seen.has(prototype);
      prototype = Object.getPrototypeOf(prototype)) {
      seen.add(prototype);
      const tag = Object.getOwnPropertyDescriptor(prototype, Symbol.toStringTag);
      if (tag?.value === "Promise") return true;
    }
    return false;
  } catch {
    return false;
  }
}

function suppressRejection(value: Promise<unknown>): void {
  try {
    // Subscribe with the native method. `Promise.resolve` can read an own
    // `then` getter; if that access throws, the original rejection is lost.
    void Promise.prototype.then.call(value, undefined, () => {});
  } catch {
    // A tag-only thenable has no promise slots and no pending rejection.
  }
}

function errorText(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error);
  } catch {
    return "unknown error";
  }
}

function checkNode(node: UINode, path: string): Extract<ValidateResult, { ok: false }> | undefined {
  for (const [event, handler] of Object.entries(node.on ?? {})) {
    if (handler.patch && (handler.action !== "state.patch" || handler.args || handler.status !== undefined ||
        handler.setState || !Object.keys(handler.patch.set).length)) {
      return fail(`${path}.on.${event}`, undefined, "Invalid state.patch handler.");
    }
  }
  const seen = new Set<string>();
  for (const [index, child] of (node.children ?? []).entries()) {
    const childPath = `${path}.children[${index}]`;
    if (child.id && seen.has(child.id)) return fail(`${childPath}.id`, undefined, "Sibling node IDs must be unique.");
    if (child.id) seen.add(child.id);
    const problem = checkNode(child, childPath);
    if (problem) return problem;
  }
  if (node.repeat) return checkNode(node.repeat.template, `${path}.repeat.template`);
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

function fail(path: string, reference: string | undefined, message: string): Extract<ValidateResult, { ok: false }> {
  return { ok: false, diagnostic: { code: "INVALID_SPEC", path, reference, message } };
}
