import { missingRequiredProp, validateSpec, type Diagnostic, type UINode, type UISpec } from "@unfol/core";

export type PropType = "string" | "number" | "boolean" | "array" | "object";

export type MountErrorCode =
  | Diagnostic["code"]
  | "UNKNOWN_COMPONENT"
  | "UNKNOWN_PROP"
  | "MISSING_PROP"
  | "INVALID_PROP"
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

export type PropContract = {
  type: PropType;
  editable?: boolean;
  required?: boolean;
};

export type ComponentContract = {
  props?: Record<string, PropContract>;
  events?: readonly string[];
  acceptsChildren?: boolean;
};

export type ViewSourcesOptions = {
  state?: Record<string, unknown>;
  data?: Record<string, unknown>;
};

export type Sources = {
  state: Record<string, unknown>;
  data: Record<string, unknown>;
};

export type NodePlan<T extends ComponentContract> = {
  node: UINode;
  component: T;
  bindings: ReadonlyMap<string, Binding>;
  children: NodePlan<T>[];
  repeat?: RepeatPlan<T>;
};

export type RepeatPlan<T extends ComponentContract> = {
  source: string;
  key: string;
  state: Sources["state"];
  template: NodePlan<T>;
  path: string;
};

type Source = {
  kind: "state" | "data";
  key: string;
};

export type Binding = { source: Source; route: string; contract: PropContract };

export function parseViewSpec(input: unknown): UISpec {
  const result = validateSpec(input);
  if (!result.ok) throw new MountError(result.diagnostic);
  return result.spec;
}

export function createSources(spec: UISpec, options: ViewSourcesOptions): Sources {
  const state = structuredClone({ ...spec.state, ...options.state });
  return {
    state: Object.assign(Object.create(null), state),
    data: Object.assign(Object.create(null), options.data),
  };
}

/** Resolves every component, binding and handler before anything is mounted. */
export function planTree<T extends ComponentContract>(
  node: UINode,
  sources: Sources,
  registry: { components: Readonly<Record<string, T>>; actions?: Readonly<Record<string, unknown>> },
  path = "root",
  deferRecordData = false,
): NodePlan<T> {
  const { components, actions } = registry;
  const component = Object.hasOwn(components, node.type) ? components[node.type] : undefined;
  if (!component) {
    throw new MountError({
      code: "UNKNOWN_COMPONENT",
      path: `${path}.type`,
      reference: node.type,
      message: `Component "${node.type}" is not registered.`,
    });
  }

  assertProps(node, component, path);
  const bindings = planBindings(node, component, sources, path, deferRecordData);
  assertHandlers(node, component, sources, actions, path, deferRecordData);

  const children = node.children ?? [];
  if ((children.length > 0 || node.repeat) && !component.acceptsChildren) {
    throw new MountError({
      code: "UNEXPECTED_CHILDREN",
      path: `${path}.children`,
      reference: node.type,
      message: `Component "${node.type}" does not accept children.`,
    });
  }

  let repeat: RepeatPlan<T> | undefined;
  if (node.repeat) {
    const state = node.repeat.state ?? {};
    const repeatPath = `${path}.repeat`;
    repeat = {
      source: node.repeat.from.slice("data.".length), key: node.repeat.key, state, path: repeatPath,
      template: planTree(node.repeat.template, { state, data: {} }, registry, `${repeatPath}.template`, true),
    };
    if (!deferRecordData) resolveRows(repeat, sources.data[repeat.source]);
  }
  return {
    node,
    component,
    bindings,
    repeat,
    children: children.map((child, index) => planTree(child, sources, registry, `${path}.children[${index}]`, deferRecordData)),
  };
}

function assertProps(node: UINode, component: ComponentContract, path: string): void {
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

    const actual = valueType(value);
    if (actual !== contract.type) {
      throw new MountError({
        code: "INVALID_PROP",
        path: `${path}.props.${name}`,
        reference: actual,
        message: `Prop "${name}" of "${node.type}" expects ${contract.type}, received ${actual}.`,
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
): ReadonlyMap<string, Binding> {
  const declared = component.props ?? {};
  const bindings = new Map<string, Binding>();

  for (const [prop, route] of Object.entries(node.bind ?? {})) {
    const contract = Object.hasOwn(declared, prop) ? declared[prop] : undefined;
    if (!contract) {
      throw new MountError({
        code: "UNKNOWN_PROP",
        path: `${path}.bind.${prop}`,
        reference: prop,
        message: `Component "${node.type}" does not declare a "${prop}" prop.`,
      });
    }

    const source = parseSource(route);
    if (!source) {
      throw new MountError({
        code: "INVALID_BINDING",
        path: `${path}.bind.${prop}`,
        reference: route,
        message: `Prop "${prop}" of "${node.type}" has invalid route "${route}". Use "state.<field>" or "data.<field>".`,
      });
    }
    if (contract.editable && source.kind !== "state") {
      throw new MountError({
        code: "INVALID_BINDING",
        path: `${path}.bind.${prop}`,
        reference: route,
        message: `Editable prop "${prop}" of "${node.type}" must bind to state, not "${route}".`,
      });
    }

    if (deferRecordData && source.kind === "data") {
      bindings.set(prop, { source, route, contract });
      continue;
    }

    const resolved = readSource(source, sources);
    if (!resolved.found) {
      throw new MountError({
        code: "INVALID_BINDING",
        path: `${path}.bind.${prop}`,
        reference: route,
        message: `Prop "${prop}" of "${node.type}" binds to missing route "${route}".`,
      });
    }

    const actual = valueType(resolved.value);
    if (actual !== contract.type) {
      throw new MountError({
        code: "INVALID_BINDING",
        path: `${path}.bind.${prop}`,
        reference: route,
        message: `Prop "${prop}" of "${node.type}" expects ${contract.type} from "${route}", received ${actual}.`,
      });
    }
    bindings.set(prop, { source, route, contract });
  }
  return bindings;
}

function assertHandlers(
  node: UINode,
  component: ComponentContract,
  sources: Sources,
  actions: Readonly<Record<string, unknown>> | undefined,
  path: string,
  deferRecordData: boolean,
): void {
  for (const [event, handler] of Object.entries(node.on ?? {})) {
    if (!component.events?.includes(event)) {
      throw new MountError({
        code: "UNKNOWN_EVENT",
        path: `${path}.on.${event}`,
        reference: event,
        message: `Component "${node.type}" does not declare the "${event}" event.`,
      });
    }

    if (!actions || !Object.hasOwn(actions, handler.action)) {
      throw new MountError({
        code: "UNKNOWN_ACTION",
        path: `${path}.on.${event}.action`,
        reference: handler.action,
        message: `Action "${handler.action}" is not registered.`,
      });
    }

    for (const [name, arg] of Object.entries(handler.args ?? {})) {
      const source = parseSource(arg.from);
      if (deferRecordData && source?.kind === "data") continue;
      if (!readSource(source, sources).found) {
        throw new MountError({
          code: "UNKNOWN_SOURCE",
          path: `${path}.on.${event}.args.${name}`,
          reference: arg.from,
          message: `Argument "${name}" of "${handler.action}" references missing route "${arg.from}".`,
        });
      }
    }
  }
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

export function resolveRows<T extends ComponentContract>(repeat: RepeatPlan<T>, items: unknown) {
  const records = keyedRecords(items, repeat.key, repeat.path);
  for (const [key, data] of records) validateRecord(repeat.template, data, `${repeat.path}[${key}]`);
  return records;
}

function validateRecord<T extends ComponentContract>(plan: NodePlan<T>, data: Sources["data"], path: string) {
  for (const [prop, binding] of plan.bindings) {
    if (binding.source.kind === "data") {
      const key = binding.source.key;
      if (!Object.hasOwn(data, key) || valueType(data[key]) !== binding.contract.type) {
        throw new MountError({ code: "INVALID_BINDING", path: `${path}.bind.${prop}`, reference: binding.route,
          message: `Expected ${binding.contract.type} at "${binding.route}" for "${plan.node.type}".` });
      }
    }
  }
  for (const [event, handler] of Object.entries(plan.node.on ?? {})) {
    for (const [name, arg] of Object.entries(handler.args ?? {})) {
      const source = parseSource(arg.from);
      if (source?.kind === "data" && !Object.hasOwn(data, source.key)) {
        throw new MountError({ code: "UNKNOWN_SOURCE", path: `${path}.on.${event}.args.${name}`,
          reference: arg.from, message: `Missing action argument source "${arg.from}".` });
      }
    }
  }
  for (const [index, child] of plan.children.entries()) validateRecord(child, data, `${path}.children[${index}]`);
  if (plan.repeat) resolveRows(plan.repeat, Object.hasOwn(data, plan.repeat.source) ? data[plan.repeat.source] : undefined);
}

export function resolveProps(plan: NodePlan<ComponentContract>, sources: Sources): Record<string, unknown> {
  const props = { ...(plan.node.props ?? {}) };
  for (const [prop, { source }] of plan.bindings) {
    props[prop] = sources[source.kind][source.key];
  }
  return props;
}

export function editableBindingKey(plan: NodePlan<ComponentContract>, prop: string, value: unknown): string {
  const { node, bindings } = plan;
  const binding = bindings.get(prop);

  if (!binding || binding.source.kind !== "state" || !binding.contract.editable) {
    throw new Error(`Prop "${prop}" of "${node.type}" is not an editable state binding.`);
  }

  const actual = valueType(value);
  if (actual !== binding.contract.type) {
    throw new Error(`Prop "${prop}" of "${node.type}" expects ${binding.contract.type}, received ${actual}.`);
  }

  return binding.source.key;
}

export function assertDataBindingValue(plan: NodePlan<ComponentContract>, prop: string, binding: Binding, value: unknown): void {
  const actual = valueType(value);
  if (actual !== binding.contract.type) {
    throw new Error(
      `Prop "${prop}" of "${plan.node.type}" expects ${binding.contract.type} from "${binding.route}", received ${actual}.`,
    );
  }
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
  for (const [name, arg] of Object.entries(handler.args ?? {})) {
    const resolved = readSource(parseSource(arg.from), sources);
    if (!resolved.found) {
      throw new Error(`Argument "${name}" of "${handler.action}" references missing route "${arg.from}".`);
    }
    args[name] = resolved.value;
  }

  const action = actions && Object.hasOwn(actions, handler.action) ? actions[handler.action] : undefined;
  if (!action) throw new Error(`Action "${handler.action}" is not registered.`);
  return { name: handler.action, action, args };
}

function parseSource(route: string): Source | null {
  const [kind, key, ...rest] = route.split(".");
  if ((kind !== "state" && kind !== "data") || !key || rest.length > 0) return null;
  return { kind, key };
}

function readSource(
  source: Source | null,
  sources: Sources,
): { found: boolean; value?: unknown } {
  if (!source) return { found: false };
  const values = sources[source.kind];
  if (!Object.hasOwn(values, source.key)) return { found: false };
  return { found: true, value: values[source.key] };
}

function valueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}
