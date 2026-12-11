import { mapChildren, rebindView } from "./state-graph";
export { sharedStateKeys } from "./state-graph";
import { BindingIndex } from "./binding-index";
import { snapshot } from "./host-values";
export { snapshotValues } from "./host-values";
import {
  acceptsCatalog, allowsEventAction, bindingPath, catalogEntry, fieldTarget, fieldValue, foldCondition, statePatchWrites, isPlainObject, localStateTarget, matchesShape, missingRequiredProp, missingRequiredSource, recordFieldNames, recordsHaveFields, rejectsChild, validateSpec,
  type ViewQueryFactory, type Catalog, type ComponentContract, type FieldConstraint, type PropContract, type Shape,
  type BindingPath, type CatalogVersion, type Comparison, type StatePatch, type Diagnostic, type UINode, type UISpec,
} from "@unfol/core";

export { ActionTracker, type ActionContext, type ActionPolicy, type ActionStatus } from "./action-status";

export { type ViewQueries, type ViewQueryFactory, replaceField, type Catalog, type CatalogVersion, type ComponentContract, type PropContract } from "@unfol/core";

export type RuntimeCatalog = CatalogVersion & Pick<Catalog, "queries" | "collections"> & (
  { components?: never; actions?: never } | Pick<Catalog, "components" | "actions">
);

export type PropType = Shape["type"];

export type MountErrorCode =
  | Diagnostic["code"]
  | "INCOMPATIBLE_CATALOG"
  | "UNKNOWN_COMPONENT"
  | "UNKNOWN_PROP"
  | "MISSING_PROP"
  | "INVALID_PROP"
  | "INVALID_ARGUMENT"
  | "INVALID_ACTION_RESULT"
  | "UNEXPECTED_CHILDREN"
  | "UNKNOWN_EVENT"
  | "UNKNOWN_ACTION"
  | "INVALID_BINDING"
  | "UNKNOWN_SOURCE";

export class MountError extends Error {
  readonly code: MountErrorCode;
  readonly path: string;
  readonly reference?: string;

  constructor(diagnostic: Omit<Diagnostic, "code"> & { code: MountErrorCode }) {
    super(diagnostic.message);
    this.name = "MountError";
    this.code = diagnostic.code;
    this.path = diagnostic.path;
    this.reference = diagnostic.reference;
  }
}

export type ViewSourcesOptions = {
  state?: Record<string, unknown>;
  data?: Record<string, unknown>;
};

export type Sources = {
  state: Record<string, unknown>;
  data: Record<string, unknown>;
};

export type NodePlan<T extends ComponentContract> = {
  identity: readonly string[];
  path: string;
  contract: ComponentContract;
  hasConstraints: boolean;
  actionContracts?: Catalog["actions"];
  node: UINode;
  component: T;
  bindings: ReadonlyMap<string, Binding>;
  inputs: Iterable<readonly [string, Binding]>;
  arguments: ActionArgument[];
  children: NodePlan<T>[];
  repeat?: RepeatPlan<T>;
};

export type RepeatPlan<T extends ComponentContract> = {
  identity: string;
  source: Source;
  key: string;
  state: Sources["state"];
  template: NodePlan<T>;
  path: string;
};

type Source = BindingPath;
export type ActionArgument = { source: BindingPath; route: string; name: string; event: string; action: string; shape?: Shape; path: string };

export type Binding = { evaluate?: (sources: Sources) => boolean; condition?: Comparison; source: Source; route: string; contract: PropContract; strict: boolean };

export function parseViewSpec(input: unknown, catalog?: RuntimeCatalog): UISpec {
  const result = validateSpec(input);
  if (!result.ok) throw new MountError(result.diagnostic);
  assertCatalogVersion(result.spec, catalog);
  return result.spec;
}

export function prepareQueries(spec: UISpec, sources: Sources, host: { catalog?: RuntimeCatalog; queries?: ViewQueryFactory }) {
  if (!spec.queries?.length) return;
  if (!host.queries) throw new Error("Register a query host for this view.");
  return host.queries(spec, host.catalog?.queries, sources.state, sources.data, host.catalog?.collections);
}

export function assertCatalogVersion(spec: UISpec, catalog?: RuntimeCatalog): void {
  if (!!catalog?.components !== !!catalog?.actions) throw new MountError({
    code: "INCOMPATIBLE_CATALOG", path: "catalog",
    message: "A shared catalog requires both component and action contracts.",
  });
  if (!acceptsCatalog(spec.catalogVersion, catalog)) throw new MountError({
    code: "INCOMPATIBLE_CATALOG", path: "catalogVersion", reference: spec.catalogVersion,
    message: `Unsupported catalog version "${spec.catalogVersion}".`,
  });
}

export function createSources(spec: UISpec, options: ViewSourcesOptions): Sources {
  const initial = { ...spec.state, ...options.state };
  const state = spec.schemaVersion === "1.2" ? snapshot(initial) : structuredClone(initial);
  return {
    state: Object.assign(Object.create(null), state),
    data: Object.assign(Object.create(null), options.data),
  };
}

/** Revisions share state only inside the same explicitly identified document. */
export function sameView(a: UISpec, b: UISpec): boolean {
  return a.schemaVersion === "1.2" && b.schemaVersion === "1.2" && !!a.id && a.id === b.id;
}

function isStateRecord(value: unknown): value is Sources["state"] {
  return value !== null && typeof value === "object" && isPlainObject(value);
}

function stableRecordId(value: unknown): string | number | undefined {
  if (!isStateRecord(value) || !Object.hasOwn(value, "id")) return;
  const id = value.id;
  if ((typeof id === "string" && id.length > 0) || (typeof id === "number" && Number.isFinite(id))) return id;
}

function matchesRecordId(proposed: unknown, live: unknown): boolean {
  const id = stableRecordId(proposed);
  return id === undefined || id === stableRecordId(live);
}

function entriesById(values: Iterable<unknown>) {
  const records = new Map<string | number | undefined, Map<object, number>>();
  for (const value of values) {
    if (value === null || typeof value !== "object") continue;
    const id = stableRecordId(value);
    let group = records.get(id);
    if (!group) records.set(id, group = new Map());
    group.set(value, (group.get(value) ?? 0) + 1);
  }
  return records;
}

function retainedReferences(
  defaults: Sources["state"], current: Sources["state"], previousDefaults: Sources["state"],
  retainCollectionRecord: (proposed: Sources["state"], live: Sources["state"], previous: unknown, ambiguous: boolean) => void,
  reachesEdit: (value: unknown) => boolean,
) {
  type Route = "direct" | "collection" | "ambiguous";
  type Match = { proposed: object; live: object; previous: unknown; route: Route };
  type Visits = WeakMap<object, Map<object, Set<unknown>>>;
  const seen: Record<Route, Visits> = { direct: new WeakMap(), collection: new WeakMap(), ambiguous: new WeakMap() };
  // The root is a state bag and can have an unrelated editable id field.
  const candidates = new Map<object, Set<object>>([[defaults, new Set([current])]]);
  const pending: Match[] = [{ proposed: defaults, live: current, previous: previousDefaults, route: "direct" }];
  const unresolved: (() => void)[] = [];
  function link(proposed: unknown, live: unknown, previous: unknown, route: Route) {
    if (!proposed || !live || typeof proposed !== "object" || typeof live !== "object") return;
    if (Object.getPrototypeOf(proposed) !== Object.getPrototypeOf(live) &&
      !(isStateRecord(proposed) && isStateRecord(live))) return;
    if (!matchesRecordId(proposed, live)) return;
    if (route !== "ambiguous") {
      let matches = candidates.get(proposed);
      if (!matches) candidates.set(proposed, matches = new Set());
      matches.add(live);
    }
    let visits = seen[route].get(proposed);
    if (!visits) seen[route].set(proposed, visits = new Map());
    let previousValues = visits.get(live);
    if (!previousValues) visits.set(live, previousValues = new Set());
    if (previousValues.has(previous)) return;
    previousValues.add(previous);
    pending.push({ proposed, live, previous, route });
  }

  function matchRecords(
    proposed: Iterable<unknown>, live: Iterable<unknown>, previous: Iterable<unknown>, parentRoute: Route,
    match: (proposed: object, live: object, previous: object | undefined, route: Route) => void,
    needsValidation = reachesEdit,
  ) {
    const current = entriesById(live);
    const prior = entriesById(previous);
    const proposedGroups = entriesById(proposed);
    for (const [id, retained] of current) {
      const records = proposedGroups.get(id);
      const keyless = id === undefined ? undefined : proposedGroups.get(undefined);
      if (!records && !keyless) continue;
      const declarations = prior.get(id);
      const declaration = declarations?.size === 1 ? declarations.keys().next().value : undefined;
      const unique = parentRoute !== "ambiguous" && id !== undefined && records?.size === 1 && retained.size === 1;
      if (unique) {
        match(records.keys().next().value!, retained.keys().next().value!, declaration, "collection");
        if (!keyless || records.values().next().value! >= retained.values().next().value!) continue;
      }
      const affected = Array.from(retained).filter(([value]) => needsValidation(value));
      if (!affected.length) continue;
      // Resolve explicit aliases first. Unmatched declarations can constrain edits, but cannot graft a reference.
      unresolved.push(() => {
        const explicit = new Map<object, { declarations: object[]; count: number }>();
        const unmatched: object[] = [];
        let unmatchedCount = 0;
        for (const [next, count] of records ?? []) {
          const matches = candidates.get(next);
          if (matches?.size !== 1) {
            unmatched.push(next);
            unmatchedCount += count;
            continue;
          }
          const value = matches.values().next().value!;
          let aliases = explicit.get(value);
          if (!aliases) explicit.set(value, aliases = { declarations: [], count: 0 });
          aliases.declarations.push(next);
          aliases.count += count;
        }
        for (const [value, count] of affected) {
          const aliases = explicit.get(value);
          if (!unique) {
            for (const next of aliases?.declarations ?? []) match(next, value, declaration, "ambiguous");
            // An explicit alias only accounts for the occurrences it declares.
            if ((aliases?.count ?? 0) < count) {
              for (const next of unmatched) match(next, value, declaration, "ambiguous");
            }
          }
          // A reference can retain a shared field after losing its ID, even in a separate collection.
          const keyedCount = unique ? records.values().next().value! : (aliases?.count ?? 0) + unmatchedCount;
          if (keyless && keyedCount < count) {
            for (const next of keyless.keys()) {
              const matches = candidates.get(next);
              if (matches?.size === 1 && !matches.has(value)) continue;
              match(next, value, declaration, "ambiguous");
            }
          }
        }
      });
    }
  }

  // Visit every competing path before resolving aliases so traversal order cannot pick a draft.
  let nextMatch = 0;
  let nextUnresolved = 0;
  while (nextMatch < pending.length || nextUnresolved < unresolved.length) {
    if (nextMatch === pending.length) {
      unresolved[nextUnresolved++]!();
      continue;
    }
    const { proposed, live, previous, route } = pending[nextMatch++]!;
    if (Array.isArray(proposed) && Array.isArray(live)) {
      matchRecords(proposed, live, Array.isArray(previous) ? previous : [], route, link);
    } else if (proposed instanceof Map && live instanceof Map) {
      const prior = previous instanceof Map ? previous : undefined;
      for (const [key, value] of proposed) {
        if (live.has(key)) link(value, live.get(key), prior?.get(key), route === "ambiguous" ? route : "collection");
      }
      matchRecords(proposed.keys(), live.keys(), prior?.keys() ?? [], route, (from, to, before, entryRoute) => {
        link(from, to, before, entryRoute);
        link(proposed.get(from), live.get(to), before === undefined ? undefined : prior?.get(before), entryRoute);
      }, key => reachesEdit(key) || reachesEdit(live.get(key)));
    } else if (proposed instanceof Set && live instanceof Set) {
      matchRecords(proposed, live, previous instanceof Set ? previous : [], route, link);
    } else if (ArrayBuffer.isView(proposed) && ArrayBuffer.isView(live)) {
      link(proposed.buffer, live.buffer, undefined, route);
    } else if (proposed instanceof Error && live instanceof Error) {
      link(fieldValue(proposed, ["cause"]), fieldValue(live, ["cause"]), fieldValue(previous, ["cause"]), route);
    } else if (isStateRecord(proposed) && isStateRecord(live)) {
      if (route !== "direct") retainCollectionRecord(proposed, live, previous, route === "ambiguous");
      const prior = isStateRecord(previous) ? previous : undefined;
      for (const [key, value] of Object.entries(proposed)) {
        if (!Object.hasOwn(live, key)) continue;
        if (route === "direct" && prior && (!Object.hasOwn(prior, key) || valueType(value) !== valueType(prior[key]))) continue;
        link(value, live[key], prior?.[key], route);
      }
    }
  }
  const references = new Map<object, object>();
  for (const [proposed, matches] of candidates) {
    if (matches.size === 1) references.set(proposed, matches.keys().next().value!);
  }
  return references;
}

function reachesEditedRecord(value: unknown, editedFields: ReadonlyMap<object, unknown>): boolean {
  const pending = [value];
  const seen = new Set<object>();
  for (const item of pending) {
    if (item === null || typeof item !== "object" || seen.has(item)) continue;
    if (editedFields.has(item)) return true;
    seen.add(item);
    if (item instanceof Map) for (const [key, value] of item) pending.push(key, value);
    else if (item instanceof Set) for (const value of item) pending.push(value);
    else if (item instanceof Error) pending.push(item.cause);
    else if (Array.isArray(item) || isStateRecord(item)) {
      for (const child of Object.values(item)) pending.push(child);
    }
  }
  return false;
}

export function revisionState(defaults: Sources["state"], current: Sources["state"], previousDefaults = current) {
  type RecordState = Sources["state"];
  type Edit = { target: RecordState; key: string; value?: unknown; retainedDefaults?: unknown[]; reset?: boolean };
  const edits: Edit[] = [];
  const visited = new WeakMap<RecordState, Map<RecordState, Set<RecordState>>>();

  function keepsField(previous: RecordState, key: string, value: unknown) {
    return Object.hasOwn(previous, key) && valueType(value) === valueType(previous[key]);
  }

  function compare(next: RecordState, live: RecordState, previous: RecordState) {
    // Each of these graphs can contain aliases independently of the other two.
    let definitions = visited.get(live);
    if (!definitions) visited.set(live, definitions = new Map());
    let previousRecords = definitions.get(next);
    if (!previousRecords) definitions.set(next, previousRecords = new Set());
    if (previousRecords.has(previous)) return;
    previousRecords.add(previous);
    for (const key of Object.keys(previous)) {
      if (!Object.hasOwn(next, key)) edits.push({ target: live, key });
    }
    for (const [key, value] of Object.entries(next)) {
      const declared = previous[key];
      const existing = live[key];
      if (keepsField(previous, key, value)) {
        if (isStateRecord(value) && isStateRecord(declared) && isStateRecord(existing)) {
          // A new default record starts a fresh draft. A live selection only
          // survives while the default keeps the same record identity.
          if (stableRecordId(value) !== stableRecordId(declared)) edits.push({ target: live, key, value, reset: true });
          else if (matchesRecordId(declared, existing) && matchesRecordId(value, existing)) {
            compare(value, existing, declared);
          }
        }
      } else edits.push({ target: live, key, value });
    }
  }

  compare(defaults, current, previousDefaults);
  // Keep no-op edits in a revision with changes so they can still reveal a conflict.
  const changed = edits.some(edit => {
    const present = Object.hasOwn(edit.target, edit.key);
    return Object.hasOwn(edit, "value") ? !present || !Object.is(edit.target[edit.key], edit.value) : present;
  });
  if (!changed) return current;
  const conflictingChange = (key: string) => new Error(`Conflicting changes to shared state field ${JSON.stringify(key)}.`);
  const editedFields = new Map<RecordState, Edit[]>();
  // A route can keep a field without producing its own edit.
  for (const edit of edits) {
    const { target, key } = edit;
    if (!Object.hasOwn(target, key)) continue;
    const removes = !Object.hasOwn(edit, "value");
    if (removes || !Object.is(target[key], edit.value)) {
      let fields = editedFields.get(target);
      if (!fields) editedFields.set(target, fields = []);
      fields.push(edit);
    }
    if (!edit.reset) for (const [definition, previousRecords] of visited.get(target)!) {
      if (!Object.hasOwn(definition, key)) continue;
      if (removes) throw conflictingChange(key);
      const value = definition[key];
      for (const previous of previousRecords) {
        if (!keepsField(previous, key, value)) continue;
        (edit.retainedDefaults ??= []).push(value);
        break;
      }
    }
  }
  const graftObjects = edits.some(edit => edit.value !== null && typeof edit.value === "object");
  let liveRecords = new Map<object, object>();
  if (graftObjects || editedFields.size > 0) {
    const references = retainedReferences(defaults, current, previousDefaults, (proposed, live, previous, ambiguous) => {
      const fields = editedFields.get(live);
      if (!fields) return;
      for (const edit of fields) {
        if (edit.reset) continue;
        const { key, value } = edit;
        if (!Object.hasOwn(proposed, key)) continue;
        const declared = proposed[key];
        if (!Object.hasOwn(edit, "value") || valueType(declared) !== valueType(value)) {
          throw conflictingChange(key);
        }
        const retained = isStateRecord(previous) ? keepsField(previous, key, declared)
          : ambiguous && valueType(live[key]) === valueType(declared);
        if (retained) {
          (edit.retainedDefaults ??= []).push(declared);
        }
      }
    }, value => editedFields.size > 0 && reachesEditedRecord(value, editedFields));
    if (graftObjects) liveRecords = references;
  }
  // Clone the correspondence with the graphs so new containers can point to
  // retained drafts at any depth without changing either accepted snapshot.
  const pending = structuredClone({ current, edits, liveRecords });
  const grafted = new WeakMap<object, object>();
  function graft(value: unknown): unknown {
    if (!value || typeof value !== "object") return value;
    const retained = pending.liveRecords.get(value) ?? grafted.get(value);
    if (retained) return retained;
    if (ArrayBuffer.isView(value)) {
      const buffer = pending.liveRecords.get(value.buffer);
      if (buffer instanceof ArrayBuffer && buffer !== value.buffer) {
        const view = rebindView(value, buffer);
        grafted.set(value, view);
        return view;
      }
    }
    grafted.set(value, value);
    mapChildren(value, graft);
    return value;
  }
  const remove = Symbol("remove");
  const changes = new Map<RecordState, Map<string, unknown>>();
  for (const edit of pending.edits) {
    let value = Object.hasOwn(edit, "value") ? graft(edit.value) : remove;
    if (edit.retainedDefaults && !edit.reset) {
      const live = edit.target[edit.key];
      if (!Object.is(live, value) && edit.retainedDefaults.some(retained => !Object.is(graft(retained), value))) {
        throw conflictingChange(edit.key);
      }
      value = live;
    }
    let fields = changes.get(edit.target);
    if (!fields) changes.set(edit.target, fields = new Map());
    if (fields.has(edit.key) && !Object.is(fields.get(edit.key), value)) {
      throw conflictingChange(edit.key);
    }
    fields.set(edit.key, value);
  }
  for (const [target, fields] of changes) {
    for (const [key, value] of fields) {
      if (value === remove) delete target[key];
      else Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return pending.current;
}

export function nodeIdentity(node: UINode, index: number) {
  return JSON.stringify([node.type, node.id ?? index]);
}

/** Resolves every component, binding and handler before anything is mounted. */
export function planTree<T extends ComponentContract>(
  node: UINode,
  sources: Sources,
  registry: { components: Readonly<Record<string, T>>; actions?: Readonly<Record<string, unknown>>; catalog?: RuntimeCatalog },
  path = "root",
  deferRecordData = false,
  identity: readonly string[] = [nodeIdentity(node, 0)],
  viewState = sources.state,
): NodePlan<T> {
  const { components, actions, catalog } = registry;
  const component = catalogEntry(components, node.type);
  const contract = catalog?.components ? catalogEntry(catalog.components, node.type) : component;
  if (!component || !contract) {
    throw new MountError({
      code: "UNKNOWN_COMPONENT",
      path: `${path}.type`,
      reference: node.type,
      message: `Component "${node.type}" is not registered.`,
    });
  }

  const strict = catalog?.components !== undefined;
  assertProps(node, contract, path, strict);
  const { bindings, inputs } = planBindings(node, contract, sources, path, deferRecordData, strict);
  const args = planArguments(node, contract, sources, actions, catalog?.actions, path, deferRecordData, viewState);

  const children = node.children ?? [];
  if ((children.length > 0 || node.repeat) && !contract.acceptsChildren) {
    throw new MountError({
      code: "UNEXPECTED_CHILDREN",
      path: `${path}.children`,
      reference: node.type,
      message: `Component "${node.type}" does not accept children.`,
    });
  }
  const rejected = rejectsChild(contract, node);
  if (rejected !== undefined) {
    throw new MountError({
      code: "UNEXPECTED_CHILDREN", path: `${path}.children`, reference: rejected,
      message: `Component "${node.type}" does not accept "${rejected}" as a child.`,
    });
  }

  let repeat: RepeatPlan<T> | undefined;
  if (node.repeat) {
    const state = node.repeat.state ?? {};
    const repeatPath = `${path}.repeat`;
    repeat = {
      identity: JSON.stringify([node.repeat.from, node.repeat.key, nodeIdentity(node.repeat.template, 0)]),
      source: repeatSource(node.repeat.from, deferRecordData, repeatPath), key: node.repeat.key, state, path: repeatPath,
      template: planTree(node.repeat.template, { state, data: {} }, registry, `${repeatPath}.template`, true, undefined, viewState),
    };
    if (!deferRecordData) resolveRows(repeat, readSource(repeat.source, sources).value);
  }
  const childPlans = children.map((child, index) => planTree(child, sources, registry, `${path}.children[${index}]`, deferRecordData,
    [...identity, nodeIdentity(child, index)], viewState));
  const plan: NodePlan<T> = {
    identity, path, contract, actionContracts: catalog?.actions,
    hasConstraints: !!(contract.constraints?.length || repeat?.template.hasConstraints || childPlans.some(child => child.hasConstraints)),
    node,
    component,
    bindings, inputs,
    arguments: args,
    repeat,
    children: childPlans,
  };
  if (!deferRecordData) assertFieldConstraints(plan, sources);
  return plan;
}

function assertProps(node: UINode, component: ComponentContract, path: string, strict: boolean): void {
  const declared = component.props ?? {};
  const missing = missingRequiredProp(node, declared);
  if (missing !== undefined) {
    throw new MountError({
      code: "MISSING_PROP",
      path: `${path}.props.${missing}`,
      reference: missing,
      message: `Component "${node.type}" requires prop "${missing}".`,
    });
  }
  const sources = missingRequiredSource(component, node);
  if (sources) throw new MountError({
    code: "MISSING_PROP", path, message: `Component "${node.type}" requires ${sources.join(" or ")}.`,
  });

  for (const [name, value] of Object.entries(node.props ?? {})) {
    const contract = Object.hasOwn(declared, name) ? declared[name] : undefined;
    if (!contract) {
      throw new MountError({
        code: "UNKNOWN_PROP",
        path: `${path}.props.${name}`,
        reference: name,
        message: `Component "${node.type}" does not declare a "${name}" prop.`,
      });
    }

    if (!matchesProp(value, contract, strict)) {
      const actual = valueType(value);
      throw new MountError({
        code: "INVALID_PROP",
        path: `${path}.props.${name}`,
        reference: actual,
        message: propShapeMessage(name, node.type, propShapeName(contract), actual),
      });
    }
  }
}

function planBindings(
  node: UINode,
  component: ComponentContract,
  sources: Sources,
  path: string,
  deferRecordData: boolean,
  strict: boolean,
) {
  const declared = component.props ?? {};
  const bindings = new Map<string, Binding>();
  const extra: [string, Binding][] = [];

  for (const prop of new Set([...Object.keys(node.bind ?? {}), ...Object.keys(node.conditions ?? {})])) {
    const expression = catalogEntry(node.conditions, prop);
    const location = `${path}.${expression ? "conditions" : "bind"}.${prop}`;
    const contract = catalogEntry(declared, prop);
    if (!contract) throw new MountError({ code: "UNKNOWN_PROP", path: location, reference: prop,
      message: `Component "${node.type}" does not declare a "${prop}" prop.` });
    if (expression && (contract.type !== "boolean" || contract.editable || Object.hasOwn(node.bind ?? {}, prop))) {
      throw new MountError({ code: "INVALID_BINDING", path: location, reference: prop, message: "A condition requires a read-only boolean prop with no other binding." });
    }
    const input = (route: string, condition?: Comparison): Binding => {
      const source = bindingPath(route, deferRecordData);
      if (!source) {
        throw new MountError({
          code: "INVALID_BINDING",
          path: location,
          reference: route,
          message: `Prop "${prop}" of "${node.type}" has invalid route "${route}". Use "state.<field>" or "data.<field>".`,
        });
      }
      if (contract.editable && source.kind !== "state") {
        throw new MountError({
          code: "INVALID_BINDING",
          path: location,
          reference: route,
          message: `Editable prop "${prop}" of "${node.type}" must bind to state, not "${route}".`,
        });
      }
      const binding = { source, route, contract, condition, strict };
      if (!(deferRecordData && source.kind === "data")) {
        const resolved = readSource(source, sources);
        if (!resolved.found) throw new MountError({ code: "INVALID_BINDING", path: location, reference: route,
          message: `Prop "${prop}" of "${node.type}" binds to missing route "${route}".` });
        if (!matchesBinding(resolved.value, binding)) throw new MountError({ code: "INVALID_BINDING", path: location, reference: route,
          message: propShapeMessage(prop, node.type, bindingInputType(binding), valueType(resolved.value), route) });
      }
      if (bindings.has(prop)) extra.push([prop, binding]);
      else bindings.set(prop, binding);
      return binding;
    };
    if (!expression) input(node.bind![prop]!);
    else if ("from" in expression) input(expression.from, expression);
    else {
      const evaluate = foldCondition<(values: Sources) => boolean>(expression, term => {
        const binding = input(term.from, term);
        return values => compareBinding(binding, values);
      }, (op, tests) => op === "all" ? values => tests.every(test => test(values)) : values => tests.some(test => test(values)));
      bindings.get(prop)!.evaluate = evaluate;
    }
  }
  return { bindings, inputs: extra.length ? [...bindings, ...extra] : bindings };
}

function validateStatus(slot: string | undefined, state: Sources["state"], path: string, event: string) {
  if (slot && (!Object.hasOwn(state, slot) || typeof state[slot] !== "string")) {
    throw new MountError({ code: "INVALID_BINDING", path: `${path}.on.${event}.status`, reference: slot, message: "Action status requires a declared string state field." });
  }
}

function planArguments(
  node: UINode,
  component: ComponentContract,
  sources: Sources,
  actions: Readonly<Record<string, unknown>> | undefined,
  contracts: Catalog["actions"] | undefined,
  path: string,
  deferRecordData: boolean,
  viewState: Sources["state"],
): ActionArgument[] {
  const args: ActionArgument[] = [];
  for (const [event, handler] of Object.entries(node.on ?? {})) {
    validateStatus(handler.status, sources.state, path, event);
    if (!component.events?.includes(event)) {
      throw new MountError({
        code: "UNKNOWN_EVENT",
        path: `${path}.on.${event}`,
        reference: event,
        message: `Component "${node.type}" does not declare the "${event}" event.`,
      });
    }

    const location = `${path}.on.${event}`;
    if (!allowsEventAction(component, event, handler.action)) {
      throw new MountError({ code: "UNKNOWN_ACTION", path: `${location}.action`, reference: handler.action,
        message: `Action "${handler.action}" is not allowed for "${event}".` });
    }
    if (handler.patch) {
      const patchPath = `${location}.patch`;
      const targetState = handler.patch.scope === "view" ? viewState : sources.state;
      for (const write of checkedWrites(handler.patch, targetState, deferRecordData, patchPath)) {
        if (!write.source || typeof write.operand !== "object") continue;
        const argument = { event, action: handler.action, name: write.path, source: write.source, route: write.operand.from,
          shape: write.shape, path: `${patchPath}.set.${write.path}` };
        if (!(deferRecordData && write.source.kind === "data")) assertArgument(argument, readSource(write.source, sources).value);
        args.push(argument);
      }
      continue;
    }
    if (handler.setState) {
      resolveLocalStateWrite(node, event, sources.state, path);
      continue;
    }
    const contract = catalogEntry(contracts, handler.action);
    if (!actions || !Object.hasOwn(actions, handler.action) || (contracts && !contract)) {
      throw new MountError({
        code: "UNKNOWN_ACTION",
        path: `${path}.on.${event}.action`,
        reference: handler.action,
        message: `Action "${handler.action}" is not registered.`,
      });
    }

    if (contract && Object.keys(handler.args ?? {}).length !== Object.keys(contract.args).length) {
      throw new MountError({ code: "INVALID_ARGUMENT", path: `${location}.args`, reference: handler.action,
        message: `Invalid arguments for "${handler.action}".` });
    }
    for (const [name, arg] of Object.entries(handler.args ?? {})) {
      const source = bindingPath(arg.from, deferRecordData);
      const deferred = deferRecordData && source?.kind === "data";
      const resolved = deferred ? undefined : readSource(source, sources);
      if (!source || (resolved && !resolved.found)) {
        throw new MountError({
          code: "UNKNOWN_SOURCE",
          path: `${path}.on.${event}.args.${name}`,
          reference: arg.from,
          message: `Argument "${name}" of "${handler.action}" references missing route "${arg.from}".`,
        });
      }
      const shape = catalogEntry(contract?.args, name);
      const argument = { source, route: arg.from, name, event, action: handler.action, shape, path: `${location}.args.${name}` };
      if (contract && !shape) throw invalidArgument(argument);
      if (resolved) assertArgument(argument, resolved.value);
      args.push(argument);
    }
  }
  return args;
}

/** A typed identity keeps numeric and text keys distinct in both renderers. */
export function keyedRecords(items: unknown, key: string, path = "collection"): Map<string, Sources["data"]> {
  function invalid(message: string): never {
    throw new MountError({ code: "INVALID_BINDING", path, reference: key, message });
  }
  if (!Array.isArray(items)) return invalid(`Expected an array of records at ${path}.`);
  const records = new Map<string, Sources["data"]>();
  for (const item of items) {
    const value = item && typeof item === "object" && !Array.isArray(item) && Object.hasOwn(item, key)
      ? item[key] : undefined;
    if (!(typeof value === "string" && value.length > 0) && !(typeof value === "number" && Number.isFinite(value))) {
      return invalid(`Expected a string or finite number in "${key}" on every item at ${path}.`);
    }
    const identity = `${typeof value}:${value}`;
    if (records.has(identity)) return invalid(`Found a duplicate "${key}" key at ${path}: ${value}.`);
    records.set(identity, item);
  }
  return records;
}

export function resolveRows<T extends ComponentContract>(repeat: RepeatPlan<T>, items: unknown, checkConstraints = false) {
  const records = keyedRecords(items, repeat.key, repeat.path);
  for (const [key, data] of records) validateRecord(repeat.template, "data", { data, state: repeat.state }, `${repeat.path}[${key}]`, checkConstraints);
  return records;
}

/** A nested repeat starts a separate state scope for each of its own records. */
export function validateRecord(plan: NodePlan<ComponentContract>, kind: keyof Sources, sources: Sources, path: string, checkConstraints = false) {
  for (const [prop, binding] of plan.inputs) {
    if (binding.source.kind !== kind) continue;
    if (!matchesBinding(readSource(binding.source, sources).value, binding)) {
      throw new MountError({ code: "INVALID_BINDING", path: `${path}.${binding.condition ? "conditions" : "bind"}.${prop}`, reference: binding.route,
        message: `Expected ${bindingInputType(binding)} at "${binding.route}" for "${plan.node.type}".` });
    }
  }
  for (const arg of plan.arguments) {
    if (arg.source.kind !== kind) continue;
    const resolved = readSource(arg.source, sources);
    const location = path + arg.path.slice(plan.path.length);
    if (!resolved.found) {
      throw new MountError({ code: "UNKNOWN_SOURCE", path: location,
        reference: arg.route, message: `Missing action argument source "${arg.route}".` });
    }
    assertArgument({ ...arg, path: location }, resolved.value);
  }
  if (kind === "state") {
    for (const [event, handler] of Object.entries(plan.node.on ?? {})) {
      validateStatus(handler.status, sources.state, path, event);
      if (handler.setState) resolveLocalStateWrite(plan.node, event, sources.state, path);
    }
  }
  if (checkConstraints) assertFieldConstraints(plan, sources, path);
  for (const [index, child] of plan.children.entries()) validateRecord(child, kind, sources, `${path}.children[${index}]`, checkConstraints);
  if (kind === "data" && plan.repeat) resolveRows(plan.repeat, readSource(plan.repeat.source, sources).value, checkConstraints);
}

function compareBinding(binding: Binding, sources: Sources): boolean {
  const term = binding.condition!;
  return (readSource(binding.source, sources).value === term.equals) !== !!term.negate;
}

function resolveBinding(binding: Binding, sources: Sources): unknown {
  if (binding.evaluate) return binding.evaluate(sources);
  return binding.condition ? compareBinding(binding, sources) : readSource(binding.source, sources).value;
}

export function resolveProps(plan: NodePlan<ComponentContract>, sources: Sources): Record<string, unknown> {
  const props = { ...(plan.node.props ?? {}) };
  for (const [prop, binding] of plan.bindings) props[prop] = resolveBinding(binding, sources);
  return props;
}

export function editableBindingKey(plan: NodePlan<ComponentContract>, prop: string, value: unknown): string {
  const { node, bindings } = plan;
  const binding = bindings.get(prop);

  if (!binding || binding.source.kind !== "state" || !binding.contract.editable) {
    throw new Error(`Prop "${prop}" of "${node.type}" is not an editable state binding.`);
  }

  if (!matchesProp(value, binding.contract, binding.strict)) {
    const actual = valueType(value);
    throw new Error(propShapeMessage(prop, node.type, propShapeName(binding.contract), actual));
  }

  return binding.source.key;
}

export function editableBinding(plan: NodePlan<ComponentContract>, prop: string, value: unknown): BindingPath {
  editableBindingKey(plan, prop, value);
  return plan.bindings.get(prop)!.source;
}

function bindingInputType(binding: Binding) {
  return binding.condition ? typeof binding.condition.equals : propShapeName(binding.contract);
}

export function assertDataBindingValue(plan: NodePlan<ComponentContract>, prop: string, binding: Binding, value: unknown): void {
  const input = fieldValue(value, binding.source.fields);
  if (!matchesBinding(input, binding)) {
    const actual = valueType(input);
    throw new Error(propShapeMessage(prop, plan.node.type, bindingInputType(binding), actual, binding.route));
  }
}

type StateChecks = BindingIndex<(value: unknown) => void>;
const checksByPlan = new WeakMap<NodePlan<ComponentContract>, StateChecks>();

function indexStateBindings(root: NodePlan<ComponentContract>) {
  const index: StateChecks = new BindingIndex();
  function add(source: Binding["source"], check: (value: unknown) => void) {
    if (source.kind !== "state") return;
    index.add(source, check);
  }
  function visit(plan: NodePlan<ComponentContract>) {
    for (const [prop, binding] of plan.inputs) add(binding.source, value => assertDataBindingValue(plan, prop, binding, value));
    for (const arg of plan.arguments) add(arg.source, value => actionArgumentValue(arg, value));
    for (const child of plan.children) visit(child);
    // A repeat template owns a separate state and validation index.
  }
  visit(root);
  return index;
}

export function validateStateBindings(plan: NodePlan<ComponentContract>, key: string, value: unknown, fields: readonly string[] = []): void {
  let checks = checksByPlan.get(plan);
  if (!checks) {
    checks = indexStateBindings(plan);
    checksByPlan.set(plan, checks);
  }
  checks.visit(key, fields, check => check(value));
}

const missingSource = Symbol("missing source");

function actionIdentity(plan: NodePlan<ComponentContract>, event: string) {
  return JSON.stringify([plan.identity, event]);
}

const slotsByPlan = new WeakMap<NodePlan<ComponentContract>, ReadonlyMap<string, string>>();

export function trackedActionSlots(plan: NodePlan<ComponentContract>): ReadonlyMap<string, string> {
  const cached = slotsByPlan.get(plan);
  if (cached) return cached;
  const slots = new Map<string, string>();
  function visit(node: NodePlan<ComponentContract>) {
    for (const [event, handler] of Object.entries(node.node.on ?? {})) {
      if (handler.status) slots.set(actionIdentity(node, event), handler.status);
    }
    // Repeat templates have their own action tracker for each row.
    for (const child of node.children) visit(child);
  }
  visit(plan);
  slotsByPlan.set(plan, slots);
  return slots;
}

function checkedWrites(patch: StatePatch, state: Sources["state"], inRecord: boolean, path: string) {
  try { return statePatchWrites(patch, state, inRecord); }
  catch (error) { throw new MountError({ code: "INVALID_ARGUMENT", path, message: (error as Error).message }); }
}

/** All operands read the pre-event snapshot. Only the fully validated candidate is published. */
export function prepareStatePatch(patch: StatePatch, sources: Sources, target: Sources, plan: NodePlan<ComponentContract>, inRecord: boolean) {
  const writes = checkedWrites(patch, target.state, inRecord, plan.path);
  const nested = writes.some(write => write.target.fields.length > 0);
  const state = nested ? structuredClone(target.state) : { ...target.state };
  const changed = new Set<string>();
  for (const write of writes) {
    let value: unknown = write.operand;
    if (typeof write.operand === "object") {
      value = write.source ? readSource(write.source, sources).value : sources.data;
      if (!matchesShape(value, write.shape)) throw new Error(`Incompatible source "${write.operand.from}" for "${write.path}".`);
      if (typeof value === "object") value = snapshot(value);
    }
    const { key, fields } = write.target;
    const field = fieldTarget(state, [key, ...fields]);
    field.owner[field.key] = value;
    changed.add(key);
  }
  // Nested fields can be shared across state keys. Validate and notify their aliases as well.
  const keys = nested ? Object.keys(state) : [...changed];
  for (const key of keys) validateStateBindings(plan, key, state[key]);
  validateScopeConstraints(plan, { state, data: target.data });
  return { state, keys };
}

export function resolveLocalStateWrite(node: UINode, event: string, state: Sources["state"], path: string) {
  const handler = catalogEntry(node.on, event);
  if (!handler?.setState) return;
  const target = localStateTarget(handler, state);
  if (!target) {
    throw new MountError({
      code: "INVALID_ARGUMENT", path: `${path}.on.${event}.setState`, reference: handler.setState.path,
      message: "Declare a local state field of the same type and use the state.set action.",
    });
  }
  return { target, value: handler.setState.value };
}

export function resolveAction<T>(
  plan: NodePlan<ComponentContract>,
  event: string,
  sources: Sources,
  actions?: Readonly<Record<string, T>>,
) {
  const handlers = plan.node.on;
  if (!handlers || !Object.hasOwn(handlers, event)) return undefined;
  const handler = handlers[event]!;

  const args: Record<string, unknown> = {};
  for (const arg of plan.arguments) {
    if (arg.event !== event) continue;
    const record = sources[arg.source.kind];
    args[arg.name] = actionArgumentValue(arg, Object.hasOwn(record, arg.source.key) ? record[arg.source.key] : missingSource);
  }

  const action = actions && Object.hasOwn(actions, handler.action) ? actions[handler.action] : undefined;
  if (!action) throw new Error(`Action "${handler.action}" is not registered.`);
  return { name: handler.action, action, args, status: handler.status,
    resultShape: catalogEntry(plan.actionContracts, handler.action)?.result, path: `${plan.path}.on.${event}.result`,
    identity: handler.status ? actionIdentity(plan, event) : undefined };
}

export function actionArgumentValue(arg: ActionArgument, value: unknown) {
  const result = fieldValue(value, arg.source.fields, missingSource);
  if (result === missingSource) throw new Error(`Argument "${arg.name}" of "${arg.action}" references missing route "${arg.route}".`);
  assertArgument(arg, result);
  return result;
}

function invalidArgument(arg: ActionArgument) {
  return new MountError({ code: "INVALID_ARGUMENT", path: arg.path, reference: arg.route,
    message: `Argument "${arg.name}" of "${arg.action}" does not match its contract.` });
}

function assertArgument(arg: ActionArgument, value: unknown) {
  if (arg.shape && !matchesShape(value, arg.shape)) throw invalidArgument(arg);
}

export function checkActionResult(value: unknown, shape: Shape | undefined, path: string): void | Promise<void> {
  function check(result: unknown) {
    if (shape && !matchesShape(result, shape)) {
      throw new MountError({ code: "INVALID_ACTION_RESULT", path, message: "Action result does not match its contract." });
    }
  }
  if (value && typeof (value as PromiseLike<unknown>).then === "function") {
    const result = value as Promise<void>;
    return shape ? Promise.resolve(result).then(check) : result;
  }
  check(value);
}

function propShapeMessage(prop: string, component: string, expected: string, actual: string, route?: string) {
  const subject = `Prop "${prop}" of "${component}"`;
  const source = route ? ` from "${route}"` : "";
  return expected === actual ? `${subject} does not match the declared ${expected} shape${source}.`
    : `${subject} expects ${expected}${source}, received ${actual}.`;
}

function propShapeName(contract: PropContract) {
  if (contract.type === "string") {
    if (contract.values) return `one of ${contract.values.map(value => JSON.stringify(value)).join(", ")}`;
    if (contract.nonBlank) return "a non-blank string";
  }
  return contract.type;
}

function matchesProp(value: unknown, contract: PropContract, strict: boolean) {
  if (strict) return matchesShape(value, contract);
  // Legacy declarations keep outer-type validation unless opting into the string constraint.
  const { type } = contract;
  if (type === "array" && contract.minItems !== undefined) return matchesShape(value, contract);
  return type === "string" && (contract.nonBlank || contract.values) ? matchesShape(value, contract) : valueType(value) === type;
}

function matchesBinding(value: unknown, binding: Binding) {
  return binding.condition ? typeof value === typeof binding.condition.equals : matchesProp(value, binding.contract, binding.strict);
}

function assertFieldConstraint(
  plan: NodePlan<ComponentContract>, { fields, records, fieldKey }: FieldConstraint, sources: Sources, path = plan.path,
) {
  const fieldsBinding = plan.bindings.get(fields);
  const recordsBinding = plan.bindings.get(records);
  const names = fieldsBinding ? resolveBinding(fieldsBinding, sources) : catalogEntry(plan.node.props, fields);
  const rows = recordsBinding ? resolveBinding(recordsBinding, sources) : catalogEntry(plan.node.props, records);
  if (names === undefined || rows === undefined) return;
  const keys = recordFieldNames(names, fieldKey);
  if (!keys || !recordsHaveFields(keys, rows)) {
    const source = fieldsBinding ? "bind" : "props";
    throw new MountError({ code: "INVALID_PROP", path: `${path}.${source}.${fields}`, reference: records,
      message: `${fields} must exist in the bound ${records}.` });
  }
}

function assertFieldConstraints(plan: NodePlan<ComponentContract>, sources: Sources, path = plan.path) {
  for (const rule of plan.contract.constraints ?? []) assertFieldConstraint(plan, rule, sources, path);
}

type ConstraintCheck = (sources: Sources) => void;
type ConstraintChecks = {
  all: ConstraintCheck[];
  state: BindingIndex<ConstraintCheck>;
  data: BindingIndex<ConstraintCheck>;
};
type ConstraintChanges = { kind: keyof Sources; paths: Iterable<readonly [string, readonly string[]]> };

const constraintsByScope = new WeakMap<NodePlan<ComponentContract>, ConstraintChecks>();

export function validateScopeConstraints(plan: NodePlan<ComponentContract>, sources: Sources, changes?: ConstraintChanges) {
  if (!plan.hasConstraints) return;
  let checks = constraintsByScope.get(plan);
  if (!checks) {
    const index: ConstraintChecks = { all: [], state: new BindingIndex(), data: new BindingIndex() };
    function visit(node: NodePlan<ComponentContract>) {
      for (const rule of node.contract.constraints ?? []) {
        const check = (values: Sources) => assertFieldConstraint(node, rule, values);
        index.all.push(check);
        for (const prop of [rule.fields, rule.records]) {
          const source = node.bindings.get(prop)?.source;
          if (source) index[source.kind].add(source, check);
        }
      }
      // Each keyed row owns its own state and validation index.
      for (const child of node.children) if (child.hasConstraints) visit(child);
    }
    visit(plan);
    constraintsByScope.set(plan, checks = index);
  }
  let affected: Iterable<ConstraintCheck> = checks.all;
  if (changes) {
    const selected = new Set<ConstraintCheck>();
    for (const [key, fields] of changes.paths) checks[changes.kind].visit(key, fields, check => selected.add(check));
    affected = selected;
  }
  for (const check of affected) check(sources);
}

function repeatSource(route: string, inRecord: boolean, path: string): Source {
  const source = bindingPath(route, inRecord);
  if (!source || source.kind !== "data") throw new MountError({ code: "INVALID_BINDING", path: `${path}.from`, reference: route, message: `Invalid collection source "${route}".` });
  return source;
}

export function readSource(source: Source | undefined, sources: Sources): { found: boolean; value?: unknown } {
  if (!source || !Object.hasOwn(sources[source.kind], source.key)) return { found: false };
  const value = fieldValue(sources[source.kind][source.key], source.fields, missingSource);
  return value === missingSource ? { found: false } : { found: true, value };
}

function valueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function focusIdentity(element: Element): string | undefined {
  if (element.id) return JSON.stringify(["id", element.id]);
  const name = element.getAttribute("name");
  const labelledBy = element.getAttribute("aria-labelledby")?.trim();
  const labels = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement || element instanceof HTMLButtonElement ? element.labels : null;
  const label = element.getAttribute("aria-label") ||
    Array.from(labels ?? [], item => item.textContent.trim()).join(" ");
  if (name || labelledBy || label) return JSON.stringify([name, labelledBy, labelledBy ? null : label, element.getAttribute("type")]);
}

function uniqueFocusMatch(root: Element, tag: string, identity: string) {
  const elements = root.getElementsByTagName(tag);
  let match = root.localName === tag && focusIdentity(root) === identity ? root : undefined;
  for (const candidate of elements) {
    if (focusIdentity(candidate) !== identity) continue;
    if (match) return undefined;
    match = candidate;
  }
  return match;
}

/** A keyed DOM move can blur an input in hosts without state-preserving moves. */
export function captureFocus(container: Element | Document, replacingHost = false) {
  const doc = container.ownerDocument ?? (container as Document);
  const element = doc.activeElement;
  if (!(element instanceof HTMLElement) || !container.contains(element)) return () => {};
  const input = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element : undefined;
  const start = input?.selectionStart;
  const end = input?.selectionEnd;
  const direction = input?.selectionDirection;
  const host = replacingHost && container instanceof Element ? container : undefined;
  const identity = host ? focusIdentity(element) : undefined;
  const uniqueIdentity = host && identity && uniqueFocusMatch(host, element.localName, identity) === element ? identity : undefined;
  return (replacement?: Element) => {
    let target: Element | undefined = element;
    if (!element.isConnected && replacement) {
      // An inserted sibling can occupy the old position. Transfer a caret only to the same control.
      if (uniqueIdentity) target = uniqueFocusMatch(replacement, element.localName, uniqueIdentity);
      else if (!identity && host === element && replacement.localName === element.localName && !focusIdentity(replacement)) target = replacement;
      else return;
    }
    if (!(target instanceof HTMLElement) || !target.isConnected || (doc.activeElement !== doc.body && doc.activeElement !== target)) return;
    if (doc.activeElement !== target) target.focus({ preventScroll: true });
    if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
        start != null && end != null && target.selectionStart != null) {
      target.setSelectionRange(start, end, direction ?? undefined);
    }
  };
}
