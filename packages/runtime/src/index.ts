import type { UISpec } from "@unfol/core";
import {
  assertDataBindingValue, createSources, editableBindingKey, parseViewSpec, planTree, resolveAction, resolveProps,
  type Binding, type ComponentContract, type NodePlan as ViewNodePlan, type Sources, type ViewSourcesOptions,
} from "./view-model";

export { MountError, type MountErrorCode, type PropContract, type PropType } from "./view-model";

export type { Diagnostic, UIAction, UINode, UISpec } from "@unfol/core";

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
  mounted: MountedComponent;
};

type MountRuntime = Sources & {
  registry: Registry;
  dependents: Record<keyof Sources, Map<string, BindingUse[]>>;
  pendingUpdates: Set<MountedInstance>;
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
  const runtime: MountRuntime = {
    registry,
    ...createSources(spec, mountOptions),
    dependents: { state: new Map(), data: new Map() },
    pendingUpdates: new Set(),
    refreshing: false,
    active: true,
    onError: options.onError,
  };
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

function deactivate(runtime: MountRuntime): void {
  runtime.active = false;
  runtime.pendingUpdates.clear();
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

function writeBinding(
  plan: NodePlan,
  prop: string,
  value: unknown,
  runtime: MountRuntime,
): void {
  if (!runtime.active) return;
  if (runtime.refreshing) throw new Error("Unfol: cannot write a binding during a component update.");

  const key = editableBindingKey(plan, prop, value);
  if (!Object.is(runtime.state[key], value)) {
    runtime.state[key] = value;
    for (const use of runtime.dependents.state.get(key) ?? []) runtime.pendingUpdates.add(use.instance);
  }
  refresh(runtime);
}

function dispatch(plan: NodePlan, event: string, runtime: MountRuntime): void {
  // A failed refresh can leave the DOM behind the committed data until a retry succeeds.
  if (!runtime.active || runtime.refreshing || runtime.pendingUpdates.size > 0) return;

  const invocation = resolveAction(plan, event, runtime, runtime.registry.actions);
  if (!invocation) return;
  const { name, action, args } = invocation;
  if (!runtime.view) throw new Error("Unfol: cannot dispatch an action before the view is mounted.");

  try {
    const result = action(args, runtime.view);
    if (result) {
      void Promise.resolve(result).catch((error) => reportActionError(runtime, name, error));
    }
  } catch (error) {
    reportActionError(runtime, name, error);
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
  if (runtime.refreshing) throw new Error("Unfol: cannot update data during a component update.");
  const entries = Object.entries(patch);
  const affected = new Set<MountedInstance>();
  for (const [key, value] of entries) {
    for (const { instance, prop, binding } of runtime.dependents.data.get(key) ?? []) {
      assertDataBindingValue(instance.plan, prop, binding, value);
      affected.add(instance);
    }
  }
  for (const [key, value] of entries) runtime.data[key] = value;
  for (const instance of affected) runtime.pendingUpdates.add(instance);
  refresh(runtime);
}

function refresh(runtime: MountRuntime): void {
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

function resolveContainer(target: string | Element): Element {
  const container = typeof target === "string" ? document.querySelector(target) : target;
  if (!container) throw new Error(`Unfol: container "${target}" was not found.`);
  return container;
}
