import {
  acceptsCatalog, allowsEventAction, assertEditableIds, bindingPath, catalogEntry as own, fieldValue, matchesShape, migrateSpec,
  planViewQueries, foldCondition, statePatchWrites, localStateTarget, missingRequiredProp, missingRequiredSource, recordFieldNames, recordsHaveFields, rejectsChild, snapshotState, SUPPORTED_SCHEMA_VERSION, validateSpec,
  type BindingPath, type Catalog, type LayoutDiagnostic, type MigrationDiagnosticCode, type FieldConstraint, type Shape, type SpecMigration, type UINode, type UISpec,
} from "@unfol/core";
import { createQuerySession, type DataCatalog, type QueryHandlers, type QueryResult, type QuerySource } from "./data-catalog";
import { prepareGeneration } from "./prompt";

export type { ActionContract, Catalog, ComponentContract, LayoutDiagnostic, MigrationDiagnosticCode, PropContract, Shape, SpecMigration } from "@unfol/core";
export { createStarterCatalog, createViewEditor, type EditResult, type ViewChange, type ViewEdit } from "@unfol/core";
export type { DataCatalog, QueryContract, QueryHandlers, QueryResult, QuerySource } from "./data-catalog";
export { prepareGeneration, prepareViewEdit } from "./prompt";
export { inspectView } from "./inspect";

export type GenerateRequest = {
  prompt: string;
  schemaVersion: "1.0" | "1.1" | "1.2";
  catalog: Catalog;
  dataShape: Record<string, Shape>;
  dataCatalog?: DataCatalog;
};

export type GeneratedView = {
  ok: true;
  spec: UISpec;
  data?: Record<string, unknown>;
  sources?: readonly QuerySource[];
};

export type GenerateResult =
  | GeneratedView
  | { ok: false; code: "MISSING_CAPABILITY" | "INVALID_SPEC" | "MODEL_ERROR"; message: string };

export type LayoutRepair = { spec: UISpec; diagnostics: readonly LayoutDiagnostic[] };
type LayoutFailure = { ok: false; code: "LAYOUT_ERROR"; message: string; diagnostics?: readonly LayoutDiagnostic[] };
type GeneratorOptions = {
  inspectLayout?(spec: UISpec): readonly LayoutDiagnostic[] | Promise<readonly LayoutDiagnostic[]>;
  queries?: QueryHandlers;
  onPreview?(view: GeneratedView): void | Promise<void>;
};
export type GenerationContext = ReturnType<typeof prepareGeneration> & {
  runQuery(name: string, args: Record<string, unknown>): Promise<QueryResult>;
};
type Complete = (request: GenerateRequest, repair?: LayoutRepair, context?: GenerationContext) => unknown;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compatible(actual: Shape, expected: Shape): boolean {
  if (actual.type !== expected.type) return false;
  if (actual.type === "string" && expected.type === "string") {
    const { values } = expected;
    if (values && !actual.values?.every(value => values.includes(value))) return false;
    return !expected.nonBlank || actual.nonBlank === true ||
      !!actual.values?.every(value => value.trim().length > 0);
  }
  if (expected.type === "array" && actual.type === "array") {
    return (actual.minItems === undefined || actual.minItems >= (expected.minItems ?? 0)) &&
      (!expected.items || !!actual.items && compatible(actual.items, expected.items));
  }
  if (expected.type === "object" && actual.type === "object") {
    return Object.entries(expected.properties ?? {}).every(([name, shape]) => {
      const property = own(actual.properties, name);
      return property !== undefined && compatible(property, shape);
    }) && Object.entries(expected.optionalProperties ?? {}).every(([name, shape]) => {
      const property = own(actual.properties, name) ?? own(actual.optionalProperties, name);
      return property === undefined || compatible(property, shape);
    });
  }
  return true;
}

function shapeAt(data: Readonly<Record<string, Shape>>, source: BindingPath | undefined): Shape | undefined {
  if (source?.kind !== "data") return;
  let shape = own(data, source.key);
  for (const name of source.fields) shape = shape?.type === "object" ? own(shape.properties, name) : undefined;
  return shape;
}

function sourceMatches(route: string, shape: Shape, state: UISpec["state"], data: GenerateRequest["dataShape"], inRecord: boolean): boolean {
  const source = bindingPath(route, inRecord);
  if (source?.kind === "state") return matchesShape(fieldValue(own(state, source.key), source.fields), shape);
  const actual = shapeAt(data, source);
  return !!actual && compatible(actual, shape);
}

function hasFields(actual: unknown, required: unknown): boolean {
  if (Array.isArray(required)) {
    return Array.isArray(actual) && actual.length === required.length
      && required.every((item, index) => hasFields(actual[index], item));
  }
  if (!isRecord(required)) return Object.is(actual, required);
  return isRecord(actual) && Object.entries(required).every(
    ([name, value]) => Object.hasOwn(actual, name) && hasFields(actual[name], value),
  );
}

function localProp(node: UINode, prop: string, state: UISpec["state"]): unknown {
  const binding = node.bind?.[prop];
  if (!binding) return own(node.props, prop);
  const source = bindingPath(binding);
  return source?.kind === "state" ? fieldValue(own(state, source.key), source.fields) : undefined;
}

function validFields(
  rule: FieldConstraint,
  node: UINode,
  state: UISpec["state"],
  data: GenerateRequest["dataShape"],
  inRecord: boolean,
  allowDataFields: boolean,
): boolean {
  const columns = localProp(node, rule.fields, state);
  const rows = localProp(node, rule.records, state);
  if ((!node.bind?.[rule.fields] && columns === undefined) || (!node.bind?.[rule.records] && rows === undefined)) return true;

  const fieldsSource = bindingPath(node.bind?.[rule.fields] ?? "", inRecord);
  const rowsSource = bindingPath(node.bind?.[rule.records] ?? "", inRecord);
  const rowShape = shapeAt(data, rowsSource);
  if (allowDataFields && fieldsSource?.kind === "data") {
    const shape = shapeAt(data, fieldsSource);
    // The Generator can validate the shape. Both renderers check the names against the actual rows.
    const item = shape?.type === "array" ? shape.items : undefined;
    const namedField = item?.type === "object" && rule.fieldKey ? own(item.properties, rule.fieldKey) : undefined;
    const field = rule.fieldKey ? namedField : item;
    return field?.type === "string" &&
      (rowsSource?.kind === "data"
        ? rowShape?.type === "array" && rowShape.items?.type === "object"
        : recordsHaveFields([], rows));
  }
  const names = recordFieldNames(columns, rule.fieldKey);
  if (!names) return false;
  if (rowsSource?.kind === "data") {
    if (rowShape?.type !== "array" || rowShape.items?.type !== "object") return false;
    const { properties } = rowShape.items;
    return names.every((column) => own(properties, column) !== undefined);
  }
  return recordsHaveFields(names, rows);
}

export type SavedViewRequest = Pick<GenerateRequest, "catalog" | "dataShape"> & {
  /** The same initial state the host will pass when mounting the view. */
  state?: Record<string, unknown>;
};

function checkSpec(spec: UISpec, { catalog, dataShape, state: restored }: SavedViewRequest): string | undefined {
  const nodes: UINode[] = [];
  // Runtime validation merges host state after parsing the saved spec, then
  // snapshots it with the rules for that schema version.
  let state = spec.state;
  if (restored) {
    try {
      const merged = { ...spec.state, ...restored };
      state = spec.schemaVersion === "1.2" ? snapshotState(merged) : structuredClone(merged);
    } catch (error) {
      return `state: ${error instanceof Error ? error.message : "the restored state cannot be cloned"}`;
    }
  }

  if (spec.queries?.length) {
    try {
      const { fields } = planViewQueries(spec, catalog.queries, state ?? {}, dataShape, catalog.collections);
      dataShape = { ...dataShape, ...fields };
    } catch (error) {
      return error instanceof Error ? error.message : "Invalid view queries.";
    }
  }
  const viewState = state;
  function checkNode(node: UINode, path: string, state: UISpec["state"], data: GenerateRequest["dataShape"], inRecord = false): string | undefined {
    const component = own(catalog.components, node.type);
    if (!component) return `${path}.type: unknown component ${node.type}.`;
    nodes.push(node);
    if ((node.children?.length || node.repeat) && !component.acceptsChildren) return `${path}.children: ${node.type} rejects children.`;
    const rejected = rejectsChild(component, node);
    if (rejected !== undefined) return `${path}.children: ${node.type} rejects ${rejected}.`;
    const missing = missingRequiredProp(node, component.props);
    if (missing !== undefined) return `${path}.props.${missing}: required property.`;
    const sources = missingRequiredSource(component, node);
    if (sources) return `${path}: provide ${sources.join(" or ")}.`;

    for (const [prop, value] of Object.entries(node.props ?? {})) {
      const shape = own(component.props, prop);
      if (!shape || !matchesShape(value, shape)) return `${path}.props.${prop}: invalid property.`;
    }
    for (const [prop, route] of Object.entries(node.bind ?? {})) {
      const shape = own(component.props, prop);
      if (!shape || (shape.editable && !route.startsWith("state.")) || !sourceMatches(route, shape, state, data, inRecord)) {
        return `${path}.bind.${prop}: incompatible source ${route}.`;
      }
    }
    for (const [prop, condition] of Object.entries(node.conditions ?? {})) {
      const target = own(component.props, prop);
      if (target?.type !== "boolean" || target.editable || Object.hasOwn(node.bind ?? {}, prop)) {
        return `${path}.conditions.${prop}: expected a read-only boolean prop with no other binding.`;
      }
      const invalid = foldCondition<string | undefined>(condition, term => {
        const type = typeof term.equals as "string" | "number" | "boolean";
        return sourceMatches(term.from, { type }, state, data, inRecord) ? undefined : term.from;
      }, (_op, terms) => terms.find(route => route !== undefined));
      if (invalid !== undefined) return `${path}.conditions.${prop}: incompatible condition for ${invalid}.`;
    }
    const rules = component.constraints ?? (spec.schemaVersion !== "1.2" && node.type === "Table" ? [{ fields: "columns", records: "rows" }] : []);
    for (const rule of rules) {
      if (validFields(rule, node, state, data, inRecord, spec.schemaVersion === "1.2")) continue;
      const source = node.bind?.[rule.fields] ? "bind" : "props";
      return `${path}.${source}.${rule.fields}: ${rule.fields} must exist in the bound ${rule.records}.`;
    }
    for (const [event, handler] of Object.entries(node.on ?? {})) {
      if (handler.patch) {
        const location = `${path}.on.${event}.patch`;
        if (!component.events?.includes(event) || !allowsEventAction(component, event, handler.action)) {
          return `${location}: action is not allowed for this event.`;
        }
        try {
          for (const write of statePatchWrites(handler.patch, handler.patch.scope === "view" ? viewState : state, inRecord)) {
            if (write.source && typeof write.operand === "object" && !sourceMatches(write.operand.from, write.shape, state, data, inRecord)) {
              return `${location}.set.${write.path}: incompatible source ${write.operand.from}.`;
            }
          }
        } catch (error) { return `${location}: ${(error as Error).message}`; }
        continue;
      }
      if (handler.setState) {
        if (!component.events?.includes(event) || !allowsEventAction(component, event, handler.action) || !localStateTarget(handler, state)) {
          return `${path}.on.${event}.setState: declare a local state field of the same type and use the state.set action.`;
        }
        continue;
      }
      if (handler.status && typeof own(state, handler.status) !== "string") return `${path}.on.${event}.status: expected a declared string state field.`;
      const action = own(catalog.actions, handler.action);
      if (!component.events?.includes(event) || !action) return `${path}.on.${event}: unknown event or action ${handler.action}.`;
      if (!allowsEventAction(component, event, handler.action)) return `${path}.on.${event}.action: action ${handler.action} is not allowed for this event.`;
      const args = handler.args ?? {};
      if (Object.keys(args).length !== Object.keys(action.args).length) return `${path}.on.${event}.args: invalid arguments.`;
      for (const [name, arg] of Object.entries(args)) {
        const shape = own(action.args, name);
        if (!shape || !sourceMatches(arg.from, shape, state, data, inRecord)) return `${path}.on.${event}.args.${name}: incompatible source.`;
      }
    }
    for (const [index, child] of (node.children ?? []).entries()) {
      const problem = checkNode(child, `${path}.children[${index}]`, state, data, inRecord);
      if (problem) return problem;
    }
    if (node.repeat) {
      const { from, key, state: localState, template } = node.repeat;
      const collection = shapeAt(data, bindingPath(from, inRecord));
      if (collection?.type !== "array" || collection.items?.type !== "object") {
        return `${path}.repeat.from: expected an array of records at ${from}.`;
      }
      const fields = collection.items.properties ?? {};
      const keyType = own(fields, key)?.type;
      if (keyType !== "number" && keyType !== "string") return `${path}.repeat.key: invalid key field ${key}.`;
      return checkNode(template, `${path}.repeat.template`, localState, fields, true);
    }
  }

  const problem = checkNode(spec.root, "root", state, dataShape);
  if (problem) return problem;
  for (const required of catalog.required ?? []) {
    if (!nodes.some((node) => hasFields(node, required))) return `Missing required component or links: ${required.type}.`;
  }
}

/** Revalidate a stored view against the host's current catalog without a provider. */
export function validateSavedView(input: unknown, request: SavedViewRequest): GenerateResult {
  const result = validateSpec(input);
  if (!result.ok) {
    const { path, message } = result.diagnostic;
    return { ok: false, code: "INVALID_SPEC", message: path ? `${path}: ${message}` : message };
  }
  if (!acceptsCatalog(result.spec.catalogVersion, request.catalog)) {
    return { ok: false, code: "MISSING_CAPABILITY", message: `Unsupported catalog version ${result.spec.catalogVersion}.` };
  }
  const problem = checkSpec(result.spec, request);
  return problem ? { ok: false, code: "INVALID_SPEC", message: problem } : result;
}

export type OpenSavedToolRequest = SavedViewRequest & {
  /** Explicit upgrades applied before validating each stored version. */
  migrations?: readonly SpecMigration[];
};

export type SavedToolAttempt = {
  /** Zero-based position in the supplied list, newest first. */
  version: number;
  code: MigrationDiagnosticCode | "MISSING_CAPABILITY";
  message: string;
};

export type OpenSavedToolResult =
  | {
    ok: true;
    spec: UISpec;
    /** Position of the accepted version in the supplied list. */
    version: number;
    /** True when a version older than the newest one was needed. */
    recovered: boolean;
    /** Schema upgrades applied to the accepted version. */
    applied: readonly string[];
    /** Newer versions skipped before this one, with their diagnostics. */
    attempts: readonly SavedToolAttempt[];
  }
  | { ok: false; code: "INCOMPATIBLE_SAVED_TOOL"; message: string; attempts: readonly SavedToolAttempt[] };

/**
 * Finds the newest stored version that can open with today's catalog.
 * `versions` is ordered newest first. This is a pure host operation: it never
 * dispatches an action or replays business work.
 */
export function openSavedTool(versions: readonly unknown[], request: OpenSavedToolRequest): OpenSavedToolResult {
  if (!Array.isArray(versions) || versions.length === 0) {
    return {
      ok: false, code: "INCOMPATIBLE_SAVED_TOOL",
      message: "A saved tool needs at least one stored version.", attempts: [],
    };
  }

  const attempts: SavedToolAttempt[] = [];
  for (let version = 0; version < versions.length; version += 1) {
    const migrated = migrateSpec(versions[version], { to: SUPPORTED_SCHEMA_VERSION, migrations: request.migrations });
    if (!migrated.ok) {
      const { path, message, code } = migrated.diagnostic;
      attempts.push({ version, code, message: path ? `${path}: ${message}` : message });
      continue;
    }
    const result = validateSavedView(migrated.spec, request);
    if (!result.ok) {
      const code = result.code === "MISSING_CAPABILITY" ? "MISSING_CAPABILITY" : "INVALID_SPEC";
      attempts.push({ version, code, message: result.message });
      continue;
    }
    return {
      ok: true, spec: result.spec, version, recovered: version > 0, applied: migrated.applied, attempts,
    };
  }

  return {
    ok: false, code: "INCOMPATIBLE_SAVED_TOOL",
    message: `No saved version is compatible with the current catalog (${versions.length} checked).`,
    attempts,
  };
}

/** A provider adapter supplies the model output; all model output is validated here. */
export function createGenerator(complete: Complete, options: GeneratorOptions & Required<Pick<GeneratorOptions, "inspectLayout">>): (request: GenerateRequest) => Promise<GenerateResult | LayoutFailure>;
export function createGenerator(complete: Complete, options?: Omit<GeneratorOptions, "inspectLayout">): (request: GenerateRequest) => Promise<GenerateResult>;
export function createGenerator(complete: Complete, options?: GeneratorOptions) {
  return async function generate(request: GenerateRequest): Promise<GenerateResult | LayoutFailure> {
    if (!request.prompt.trim()) return { ok: false, code: "INVALID_SPEC", message: "A prompt is required." };
    for (const required of request.catalog.required ?? []) {
      const component = own(request.catalog.components, required.type);
      if (!component) {
        return { ok: false, code: "MISSING_CAPABILITY", message: `Missing component ${required.type}.` };
      }
      for (const prop of [...Object.keys(required.props ?? {}), ...Object.keys(required.bind ?? {}), ...Object.keys(required.conditions ?? {})]) {
        if (!own(component.props, prop)) return { ok: false, code: "MISSING_CAPABILITY", message: `Missing property ${required.type}.${prop}.` };
      }
      for (const [event, { action }] of Object.entries(required.on ?? {})) {
        if (!component.events?.includes(event)) return { ok: false, code: "MISSING_CAPABILITY", message: `Missing event ${required.type}.${event}.` };
        if (!own(request.catalog.actions, action) || !allowsEventAction(component, event, action)) return { ok: false, code: "MISSING_CAPABILITY", message: `Missing action ${action}.` };
      }
    }

    let session: ReturnType<typeof createQuerySession> | undefined;
    let context: GenerationContext | undefined;
    try {
      if (request.catalog.editableViews || request.catalog.queries || request.catalog.collections || request.dataCatalog || options?.onPreview) {
        session = createQuerySession(request.dataCatalog ?? { queries: {} }, options?.queries ?? {}, request.dataShape);
        context = { ...prepareGeneration(request), runQuery: session.runQuery };
      }
    } catch (error) {
      return { ok: false, code: "MISSING_CAPABILITY", message: error instanceof Error ? error.message : "Invalid data catalog." };
    }
    try {
      return await generateView(request, session, context);
    } finally {
      session?.close();
    }
  };

  async function generateView(
    request: GenerateRequest,
    session?: ReturnType<typeof createQuerySession>,
    context?: GenerationContext,
  ): Promise<GenerateResult | LayoutFailure> {
    const initial = await propose(request, session, context);
    const inspectLayout = options?.inspectLayout?.bind(options);
    if (!initial.ok || !inspectLayout) return initial;
    const first = await inspect(initial.spec, inspectLayout);
    if (!Array.isArray(first)) return first;
    if (!first.length) return initial;

    const revised = await propose(request, session, context, { spec: initial.spec, diagnostics: first });
    if (!revised.ok) return revised;
    const remaining = await inspect(revised.spec, inspectLayout);
    if (!Array.isArray(remaining)) return remaining;
    if (!remaining.length) return revised;
    return {
      ok: false, code: "LAYOUT_ERROR", message: "The revised view still has layout problems.",
      diagnostics: remaining,
    };
  }

  async function propose(
    request: GenerateRequest,
    session?: ReturnType<typeof createQuerySession>,
    context?: GenerationContext,
    repair?: LayoutRepair,
  ): Promise<GenerateResult> {
    try {
      const output = await (context ? complete(request, repair, context) : repair ? complete(request, repair) : complete(request));
      if (!isStream(output)) return validateOutput(output, request, session);
      let last: GeneratedView | undefined;
      for await (const frame of output) {
        const checked = validateOutput(frame, request, session, true);
        if (!checked.ok) return checked;
        last = checked;
        if (options?.onPreview) await options.onPreview(structuredClone(checked));
      }
      return last ?? { ok: false, code: "INVALID_SPEC", message: "The model returned an empty stream." };
    } catch (error) {
      return { ok: false, code: "MODEL_ERROR", message: error instanceof Error ? error.message : "Model request failed." };
    }
  }

  function validateOutput(
    output: unknown,
    request: GenerateRequest,
    session?: ReturnType<typeof createQuerySession>,
    requireIds = session !== undefined,
  ): GenerateResult {
    if (typeof output === "string") {
      try {
        output = JSON.parse(output);
      } catch {
        return { ok: false, code: "INVALID_SPEC", message: "The model returned invalid JSON." };
      }
    }
    let proposed = output;
    try {
      const ok = fieldValue(output, ["ok"]);
      if (ok === false && fieldValue(output, ["code"]) === "MISSING_CAPABILITY") {
        const message = fieldValue(output, ["message"]);
        if (typeof message === "string") return { ok: false, code: "MISSING_CAPABILITY", message };
      }
      if (ok === true) proposed = fieldValue(output, ["spec"]);
    } catch {
      return { ok: false, code: "INVALID_SPEC", message: "The model response could not be read." };
    }

    const snapshot = session?.snapshot();
    const result = validateSavedView(proposed, { catalog: request.catalog, dataShape: snapshot?.dataShape ?? request.dataShape });
    if (!result.ok) return result;
    if (result.spec.schemaVersion !== request.schemaVersion) {
      return { ok: false, code: "INVALID_SPEC", message: "The spec uses a different schema version." };
    }
    if (requireIds && request.schemaVersion === "1.2") {
      try { assertEditableIds(result.spec); }
      catch (error) {
        return { ok: false, code: "INVALID_SPEC", message: error instanceof Error ? error.message : "Invalid block IDs." };
      }
    }
    if (request.schemaVersion === "1.2" && request.catalog.version) {
      result.spec.catalogVersion = request.catalog.version;
    }
    return request.dataCatalog && snapshot ? { ...result, data: snapshot.data, sources: snapshot.sources } : result;
  }
}

function isStream(value: unknown): value is AsyncIterable<unknown> {
  return !!value && typeof (value as Partial<AsyncIterable<unknown>>)[Symbol.asyncIterator] === "function";
}

async function inspect(spec: UISpec, inspectLayout: NonNullable<GeneratorOptions["inspectLayout"]>): Promise<LayoutDiagnostic[] | LayoutFailure> {
  try {
    return [...await inspectLayout(structuredClone(spec))];
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    return { ok: false, code: "LAYOUT_ERROR", message: `Could not inspect the view: ${message}` };
  }
}
