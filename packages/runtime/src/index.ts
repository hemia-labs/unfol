import type { UISpec } from "@unfol/core";
import {
  assertDataBindingValue, createSources, editableBindingKey, keyedRecords, parseViewSpec, planTree, resolveAction, resolveProps, resolveRows,
  type Binding, type ComponentContract, type NodePlan as ViewNodePlan, type RepeatPlan, type Sources, type ViewSourcesOptions,
} from "./view-model";

export { MountError, type MountErrorCode, type PropContract, type PropType } from "./view-model";

export type { Diagnostic, UIAction, UINode, UIRepeat, UISpec } from "@unfol/core";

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

export type ComponentDefinition = ComponentContract & {
  events?: string[];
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

export type MountOptions = ViewSourcesOptions;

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

type NodePlan = ViewNodePlan<ComponentDefinition>;

type MountedTree = {
  readonly element: Element;
  unmount(): void;
};

type MountedInstance = {
  plan: NodePlan;
  update(): void;
};

type MountRuntime = Sources & {
  registry: Registry;
  dependents: Record<keyof Sources, Map<string, BindingUse[]>>;
  collections: Set<{ plan: RepeatPlan<ComponentDefinition>; update(): void }>;
  pendingUpdates: Set<() => void>;
  parent?: MountRuntime;
  refreshing: boolean;
  view?: View;
  active: boolean;
  onError?: ActionErrorHandler;
};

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
      const spec = parseViewSpec(input);

      const container = resolveContainer(target);
      if (mountingContainers.has(container)) {
        throw new Error("Unfol: a mount is already in progress for this container.");
      }
      mountingContainers.add(container);
      try {
        return mountView(container, spec, registry, options, mountOptions);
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
  const runtime = createScope(createSources(spec, mountOptions), registry, options.onError);
  const plan = planTree(spec.root, runtime, runtime.registry);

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

function createScope(sources: Sources, registry: Registry, onError?: ActionErrorHandler, parent?: MountRuntime): MountRuntime {
  return {
    ...sources, registry, onError, parent, active: true, refreshing: false,
    dependents: { state: new Map(), data: new Map() }, pendingUpdates: new Set(), collections: new Set(),
  };
}

function deactivate(runtime: MountRuntime): void {
  runtime.active = false;
  runtime.pendingUpdates.clear();
  runtime.collections.clear();
  runtime.dependents.state.clear();
  runtime.dependents.data.clear();
}

function mountPlan(plan: NodePlan, runtime: MountRuntime): MountedTree {
  const props = resolveProps(plan, runtime);
  const mounted = plan.component.mount({
    props,
    writeBinding: (prop, value) => writeBinding(plan, prop, value, runtime),
    emit: (event) => dispatch(plan, event, runtime),
  });
  const instance = { plan, update: () => mounted.update?.(resolveProps(plan, runtime)) };
  for (const [prop, binding] of plan.bindings) {
    const { kind, key } = binding.source;
    const index = runtime.dependents[kind];
    const uses = index.get(key) ?? [];
    uses.push({ instance, prop, binding });
    index.set(key, uses);
  }

  const children: { unmount(): void }[] = [];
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
    if (plan.repeat) {
      const collection = createCollection(mounted.element, plan.repeat, runtime);
      children.push(collection);
      collection.update();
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

function createCollection(parent: Element, plan: RepeatPlan<ComponentDefinition>, owner: MountRuntime) {
  const rows = new Map<string, { scope: MountRuntime; tree: MountedTree }>();
  function remove(id: string) {
    const row = rows.get(id)!;
    rows.delete(id);
    deactivate(row.scope);
    row.tree.unmount();
  }
  const collection = {
    plan,
    update() {
      const data = keyedRecords(owner.data[plan.source], plan.key, plan.path);
      const ordered: Element[] = [];
      for (const [id, record] of data) {
        let row = rows.get(id);
        if (row) {
          updateViewData(row.scope, record);
        } else {
          const scope = createScope({ state: structuredClone(plan.state), data: Object.assign(Object.create(null), record) }, owner.registry, owner.onError, owner);
          try {
            row = { scope, tree: mountPlan(plan.template, scope) };
          } catch (error) {
            deactivate(scope);
            throw error;
          }
          rows.set(id, row);
        }
        ordered.push(row.tree.element);
      }
      for (const id of rows.keys()) if (!data.has(id)) remove(id);
      let next: Element | null = null;
      for (let index = ordered.length - 1; index >= 0; index--) {
        const element = ordered[index]!;
        if (element.parentNode !== parent || element.nextSibling !== next) {
          if (element.parentNode === parent && "moveBefore" in parent && typeof parent.moveBefore === "function") parent.moveBefore(element, next);
          else parent.insertBefore(element, next);
        }
        next = element;
      }
    },
    unmount() {
      owner.collections.delete(collection);
      let firstError: { value: unknown } | undefined;
      for (const id of rows.keys()) {
        try { remove(id); } catch (error) { firstError ??= { value: error }; }
      }
      if (firstError) throw firstError.value;
    },
  };
  owner.collections.add(collection);
  return collection;
}

/** Children clean up before their parent; the element is removed either way. */
function cleanup(children: readonly { unmount(): void }[], mounted: MountedComponent): void {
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

function writeBinding(
  plan: NodePlan,
  prop: string,
  value: unknown,
  runtime: MountRuntime,
): void {
  for (let scope: MountRuntime | undefined = runtime; scope; scope = scope.parent) {
    if (!scope.active) return;
    if (scope.refreshing) throw new Error("Unfol: cannot write a binding during a component update.");
  }

  const key = editableBindingKey(plan, prop, value);
  if (!Object.is(runtime.state[key], value)) {
    runtime.state[key] = value;
    for (const use of runtime.dependents.state.get(key) ?? []) runtime.pendingUpdates.add(use.instance.update);
  }
  refresh(runtime);
}

function dispatch(plan: NodePlan, event: string, runtime: MountRuntime): void {
  // A failed refresh can leave the DOM behind the committed data until a retry succeeds.
  let root = runtime;
  for (let scope: MountRuntime | undefined = runtime; scope; scope = scope.parent) {
    if (!scope.active || scope.refreshing || scope.pendingUpdates.size > 0) return;
    root = scope;
  }

  const invocation = resolveAction(plan, event, runtime, runtime.registry.actions);
  if (!invocation) return;
  const { name, action, args } = invocation;
  const view = root.view;
  if (!view) throw new Error("Unfol: cannot dispatch an action before the view is mounted.");

  try {
    const result = action(args, view);
    if (result) {
      void Promise.resolve(result).catch((error) => reportActionError(runtime, view, name, error));
    }
  } catch (error) {
    reportActionError(runtime, view, name, error);
  }
}

function reportActionError(runtime: MountRuntime, view: View, action: string, error: unknown): void {
  if (!runtime.active || !view.active) return;

  if (runtime.onError) {
    try {
      runtime.onError(error, { action, view });
    } catch (hostError) {
      console.error("Unfol: onError handler threw.", hostError);
    }
    return;
  }

  console.error(`Unfol: action "${action}" failed.`, error);
}

function updateViewData(runtime: MountRuntime, patch: Record<string, unknown>): void {
  if (runtime.refreshing) throw new Error("Unfol: cannot update data during a component update.");
  const entries = Object.entries(patch);
  const affected = new Set<() => void>();
  for (const [key, value] of entries) {
    for (const { instance, prop, binding } of runtime.dependents.data.get(key) ?? []) {
      assertDataBindingValue(instance.plan, prop, binding, value);
      affected.add(instance.update);
    }
  }
  for (const collection of runtime.collections) {
    if (Object.hasOwn(patch, collection.plan.source)) {
      resolveRows(collection.plan, patch[collection.plan.source]);
      affected.add(collection.update);
    }
  }
  for (const [key, value] of entries) runtime.data[key] = value;
  for (const instance of affected) runtime.pendingUpdates.add(instance);
  refresh(runtime);
}

function refresh(runtime: MountRuntime): void {
  runtime.refreshing = true;
  try {
    for (const update of runtime.pendingUpdates) {
      runtime.pendingUpdates.delete(update);
      try {
        update();
      } catch (error) {
        if (runtime.active) runtime.pendingUpdates.add(update);
        throw error;
      }
    }
  } finally {
    runtime.refreshing = false;
  }
}

function resolveContainer(target: string | Element): Element {
  const container = typeof target === "string" ? document.querySelector(target) : target;
  if (!container) throw new Error(`Unfol: container "${target}" was not found.`);
  return container;
}
