import { validateSpec, type Diagnostic, type UINode, type UISpec } from "@unfol/core";

export type { Diagnostic, UIAction, UINode, UISpec } from "@unfol/core";

export type PropType = "string" | "number" | "boolean" | "array" | "object";

export type MountErrorCode =
  | Diagnostic["code"]
  | "UNKNOWN_COMPONENT"
  | "UNKNOWN_PROP"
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
};

export type MountedComponent = {
  element: Element;
  update?(props: Record<string, unknown>): void;
  unmount?(): void;
};

export type MountContext = {
  props: Record<string, unknown>;
  writeBinding(prop: string, value: unknown): void;
  emit(event: string): void;
};

export type ComponentDefinition = {
  props?: Record<string, PropContract>;
  events?: string[];
  acceptsChildren?: boolean;
  mount(context: MountContext): MountedComponent;
};

export type ActionHandler = (
  args: Record<string, unknown>,
  view: View,
) => void | Promise<void>;

export type Registry = {
  components: Record<string, ComponentDefinition>;
  actions?: Record<string, ActionHandler>;
};

export type MountOptions = {
  state?: Record<string, unknown>;
  data?: Record<string, unknown>;
};

export type View = {
  readonly element: Element;
  readonly active: boolean;
  updateData(patch: Record<string, unknown>): void;
  unmount(): void;
};

export type ActionErrorContext = {
  action: string;
  view: View;
};

export type ActionErrorHandler = (error: unknown, context: ActionErrorContext) => void;

export type RuntimeOptions = {
  onError?: ActionErrorHandler;
};

type Sources = {
  state: Record<string, unknown>;
  data: Record<string, unknown>;
};

type NodePlan = {
  node: UINode;
  component: ComponentDefinition;
  bindings: ReadonlyMap<string, Binding>;
  children: NodePlan[];
};

type MountedTree = {
  readonly element: Element;
  unmount(): void;
};

type MountedInstance = {
  plan: NodePlan;
  mounted: MountedComponent;
};

type MountRuntime = Sources & {
  registry: Registry;
  dependents: Record<Source["kind"], Map<string, BindingUse[]>>;
  pendingUpdates: Set<MountedInstance>;
  refreshing: boolean;
  view?: View;
  active: boolean;
  onError?: ActionErrorHandler;
};

type Source = {
  kind: "state" | "data";
  key: string;
};

type Binding = { source: Source; route: string; contract: PropContract };
type BindingUse = { instance: MountedInstance; prop: string; binding: Binding };

export function defineComponent(definition: ComponentDefinition): ComponentDefinition {
  return definition;
}

// One live view per container, shared by every runtime instance.
const activeViews = new WeakMap<Element, View>();
const mountingContainers = new WeakSet<Element>();

export function createUnfol(registry: Registry, options: RuntimeOptions = {}) {
  return {
    mount(target: string | Element, input: unknown, mountOptions: MountOptions = {}): View {
      // Validate first so a missing container never masks a schema error.
      // Exactly one validation call per mount attempt, before touching the DOM.
      const validation = validateSpec(input);
      if (!validation.ok) throw new MountError(validation.diagnostic);

      const container = resolveContainer(target);
      if (mountingContainers.has(container)) {
        throw new Error("Unfol: a mount is already in progress for this container.");
      }
      mountingContainers.add(container);
      try {
        return mountView(container, validation.spec, registry, options, mountOptions);
      } finally {
        mountingContainers.delete(container);
      }
    },
  };
}

function mountView(
  container: Element,
  spec: UISpec,
  registry: Registry,
  options: RuntimeOptions,
  mountOptions: MountOptions,
): View {
  const initialState = structuredClone({ ...spec.state, ...mountOptions.state });
  const runtime: MountRuntime = {
    registry,
    state: Object.assign(Object.create(null), initialState),
    data: Object.assign(Object.create(null), mountOptions.data),
    dependents: { state: new Map(), data: new Map() },
    pendingUpdates: new Set(),
    refreshing: false,
    active: true,
    onError: options.onError,
  };
  const plan = planTree(spec.root, runtime, "root");

  let tree: MountedTree | undefined;
  try {
    // Build the new tree before releasing the previous view.
    tree = mountPlan(plan, runtime);
    activeViews.get(container)?.unmount();
    container.replaceChildren(tree.element);
  } catch (error) {
    deactivate(runtime);
    try {
      tree?.unmount();
    } catch {
      // Preserve the original mount error.
    }
    throw error;
  }

  const mountedTree = tree;
  const view: View = {
    element: mountedTree.element,
    get active() {
      return runtime.active;
    },
    updateData(patch) {
      if (!runtime.active) return;
      updateViewData(runtime, patch);
    },
    unmount() {
      if (!runtime.active) return;
      deactivate(runtime);
      try {
        mountedTree.unmount();
      } finally {
        if (activeViews.get(container) === view) activeViews.delete(container);
      }
    },
  };
  runtime.view = view;
  activeViews.set(container, view);
  return view;
}

function deactivate(runtime: MountRuntime): void {
  runtime.active = false;
  runtime.pendingUpdates.clear();
  runtime.dependents.state.clear();
  runtime.dependents.data.clear();
}

/** Resolves every component, binding and handler before anything is mounted. */
function planTree(node: UINode, runtime: MountRuntime, path: string): NodePlan {
  const components = runtime.registry.components;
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
  const bindings = planBindings(node, component, runtime, path);
  assertHandlers(node, component, runtime, path);

  const children = node.children ?? [];
  if (children.length > 0 && !component.acceptsChildren) {
    throw new MountError({
      code: "UNEXPECTED_CHILDREN",
      path: `${path}.children`,
      reference: node.type,
      message: `Component "${node.type}" does not accept children.`,
    });
  }

  return {
    node,
    component,
    bindings,
    children: children.map((child, index) => planTree(child, runtime, `${path}.children[${index}]`)),
  };
}

function mountPlan(plan: NodePlan, runtime: MountRuntime): MountedTree {
  const props = resolveProps(plan, runtime);
  const mounted = plan.component.mount({
    props,
    writeBinding: (prop, value) => writeBinding(plan, prop, value, runtime),
    emit: (event) => dispatch(plan, event, runtime),
  });
  const instance = { plan, mounted };
  for (const [prop, binding] of plan.bindings) {
    const { kind, key } = binding.source;
    const index = runtime.dependents[kind];
    const uses = index.get(key) ?? [];
    uses.push({ instance, prop, binding });
    index.set(key, uses);
  }

  const children: MountedTree[] = [];
  let active = true;

  const tree: MountedTree = {
    element: mounted.element,
    unmount() {
      if (!active) return;
      active = false;
      cleanup(children, mounted);
    },
  };

  try {
    for (const childPlan of plan.children) {
      const child = mountPlan(childPlan, runtime);
      children.push(child);
      mounted.element.append(child.element);
    }
  } catch (error) {
    deactivate(runtime);
    try {
      tree.unmount();
    } catch {
      // Preserve the mount error.
    }
    throw error;
  }

  return tree;
}

/** Children clean up before their parent; the element is removed either way. */
function cleanup(children: readonly MountedTree[], mounted: MountedComponent): void {
  let failed = false;
  let firstError: unknown;

  const record = (error: unknown) => {
    if (failed) return;
    failed = true;
    firstError = error;
  };

  for (const child of children) {
    try {
      child.unmount();
    } catch (caught) {
      record(caught);
    }
  }

  try {
    mounted.unmount?.();
  } catch (caught) {
    record(caught);
  }

  try {
    mounted.element.remove();
  } finally {
    if (failed) throw firstError;
  }
}

function assertProps(node: UINode, component: ComponentDefinition, path: string): void {
  const declared = component.props ?? {};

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
  component: ComponentDefinition,
  sources: Sources,
  path: string,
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
  component: ComponentDefinition,
  runtime: MountRuntime,
  path: string,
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

    const actions = runtime.registry.actions;
    if (!actions || !Object.hasOwn(actions, handler.action)) {
      throw new MountError({
        code: "UNKNOWN_ACTION",
        path: `${path}.on.${event}.action`,
        reference: handler.action,
        message: `Action "${handler.action}" is not registered.`,
      });
    }

    for (const [name, arg] of Object.entries(handler.args ?? {})) {
      if (!readSource(parseSource(arg.from), runtime).found) {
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

function resolveProps(plan: NodePlan, sources: Sources): Record<string, unknown> {
  const props = { ...(plan.node.props ?? {}) };
  for (const [prop, { source }] of plan.bindings) {
    props[prop] = sources[source.kind][source.key];
  }
  return props;
}

function writeBinding(
  plan: NodePlan,
  prop: string,
  value: unknown,
  runtime: MountRuntime,
): void {
  if (!runtime.active) return;

  const { node, bindings } = plan;
  const binding = bindings.get(prop);

  if (!binding || binding.source.kind !== "state" || !binding.contract.editable) {
    throw new Error(`Prop "${prop}" of "${node.type}" is not an editable state binding.`);
  }

  const actual = valueType(value);
  if (actual !== binding.contract.type) {
    throw new Error(`Prop "${prop}" of "${node.type}" expects ${binding.contract.type}, received ${actual}.`);
  }

  const { key } = binding.source;
  if (!Object.is(runtime.state[key], value)) {
    runtime.state[key] = value;
    for (const use of runtime.dependents.state.get(key) ?? []) runtime.pendingUpdates.add(use.instance);
  }
  refresh(runtime);
}

function dispatch(plan: NodePlan, event: string, runtime: MountRuntime): void {
  // A failed refresh can leave the DOM behind the committed data until a retry succeeds.
  if (!runtime.active || runtime.refreshing || runtime.pendingUpdates.size > 0) return;

  const handlers = plan.node.on;
  if (!handlers || !Object.hasOwn(handlers, event)) return;
  const handler = handlers[event]!;

  const args: Record<string, unknown> = {};
  for (const [name, arg] of Object.entries(handler.args ?? {})) {
    const resolved = readSource(parseSource(arg.from), runtime);
    if (!resolved.found) {
      throw new Error(`Argument "${name}" of "${handler.action}" references missing route "${arg.from}".`);
    }
    args[name] = resolved.value;
  }

  const actions = runtime.registry.actions;
  const action = actions && Object.hasOwn(actions, handler.action) ? actions[handler.action] : undefined;
  if (!action) throw new Error(`Action "${handler.action}" is not registered.`);
  if (!runtime.view) throw new Error("Unfol: cannot dispatch an action before the view is mounted.");

  try {
    const result = action(args, runtime.view);
    if (result) {
      void Promise.resolve(result).catch((error) => reportActionError(runtime, handler.action, error));
    }
  } catch (error) {
    reportActionError(runtime, handler.action, error);
  }
}

function reportActionError(runtime: MountRuntime, action: string, error: unknown): void {
  if (!runtime.active || !runtime.view) return;

  if (runtime.onError) {
    try {
      runtime.onError(error, { action, view: runtime.view });
    } catch (hostError) {
      console.error("Unfol: onError handler threw.", hostError);
    }
    return;
  }

  console.error(`Unfol: action "${action}" failed.`, error);
}

function updateViewData(runtime: MountRuntime, patch: Record<string, unknown>): void {
  const entries = Object.entries(patch);
  const affected = new Set<MountedInstance>();
  for (const [key, value] of entries) {
    for (const { instance, prop, binding } of runtime.dependents.data.get(key) ?? []) {
      const actual = valueType(value);
      if (actual !== binding.contract.type) {
        throw new Error(
          `Prop "${prop}" of "${instance.plan.node.type}" expects ${binding.contract.type} from "${binding.route}", received ${actual}.`,
        );
      }
      affected.add(instance);
    }
  }
  for (const [key, value] of entries) runtime.data[key] = value;
  for (const instance of affected) runtime.pendingUpdates.add(instance);
  refresh(runtime);
}

function refresh(runtime: MountRuntime): void {
  if (runtime.refreshing) return;
  runtime.refreshing = true;
  try {
    for (const instance of runtime.pendingUpdates) {
      runtime.pendingUpdates.delete(instance);
      try {
        instance.mounted.update?.(resolveProps(instance.plan, runtime));
      } catch (error) {
        if (runtime.active) runtime.pendingUpdates.add(instance);
        throw error;
      }
    }
  } finally {
    runtime.refreshing = false;
  }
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

function resolveContainer(target: string | Element): Element {
  const container = typeof target === "string" ? document.querySelector(target) : target;
  if (!container) throw new Error(`Unfol: container "${target}" was not found.`);
  return container;
}

function valueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}
