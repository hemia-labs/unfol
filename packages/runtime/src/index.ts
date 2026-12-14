import { BindingIndex } from "./binding-index";
import { sharedStateKeys } from "./state-graph";
import { fieldTarget, type BindingPath, type UISpec, type ViewQueryFactory } from "@unfol/core";
import {
  ActionTracker, actionArgumentValue, assertDataBindingValue, checkActionResult, captureFocus, createSources, editableBinding, keyedRecords,
  nodeIdentity, prepareQueries, parseViewSpec, planTree, prepareStatePatch, readSource, resolveAction, resolveLocalStateWrite, resolveProps, resolveRows, revisionState, sameView, snapshotValues, trackedActionSlots, validateRecord, validateScopeConstraints, validateStateBindings,
  type ActionArgument, type ActionContext, type ActionPolicy, type Binding, type ComponentContract, type NodePlan as ViewNodePlan, type RepeatPlan, type RuntimeCatalog, type Sources, type ViewSourcesOptions,
} from "./view-model";

export { type ActionContext, type ActionPolicy, type ActionStatus, MountError, type MountErrorCode, type PropContract, type PropType, type RuntimeCatalog } from "./view-model";

export type { ActionContract, Catalog, ComponentContract, Shape, Diagnostic, UIAction, UINode, UIRepeat, UISpec } from "@unfol/core";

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

export type ActionHandler<Result = void | Promise<void>> = (
  args: Record<string, unknown>,
  view: View,
  context?: ActionContext,
) => Result;

/** Host policy for a registered action. Plain function registrations are not cancellable and stay retryable. */
export type ActionDefinition<Result = void | Promise<void>> = ActionPolicy & { run: ActionHandler<Result> };
export type ActionRegistration = ActionHandler<unknown> | ActionDefinition<unknown>;

export type Registry = {
  queries?: ViewQueryFactory;
  catalog?: RuntimeCatalog;
  components: Record<string, ComponentDefinition>;
  actions?: Record<string, ActionRegistration>;
};

function actionDefinition(entry: ActionRegistration): { run: ActionHandler<unknown>; policy: ActionPolicy } {
  if (typeof entry === "function") return { run: entry, policy: { cancellable: false, retryable: true } };
  return {
    // Preserve the host object as the receiver of its own method.
    run: entry.run.bind(entry),
    policy: { cancellable: entry.cancellable === true, retryable: entry.retryable !== false },
  };
}

export type MountOptions = ViewSourcesOptions;

export type View = {
  readonly element: Element;
  readonly active: boolean;
  updateSpec(spec: unknown): void;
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
  onCleanupError?(error: unknown, context: { view: View; revision: "committed" | "rejected" }): void;
};

type NodePlan = ViewNodePlan<ComponentDefinition>;

type Revision = {
  undo: (() => void)[];
  discard: (() => void)[];
  onCommit: (() => void)[];
  mounted: WeakSet<MountedComponent>;
  newTrees: WeakSet<MountedTree>;
  updated: WeakSet<MountedComponent>;
};

type MountedTree = {
  revise(next: NodePlan, revision: Revision): void;
  readonly element: Element;
  unmount(): void;
};

type MountedInstance = {
  plan: NodePlan;
  update(): void;
};

type ViewHost = {
  container: Element;
  registry: Registry;
  refreshing: boolean;
  revision?: Revision;
  copyValues(values: Record<string, unknown>): Record<string, unknown>;
  onError?: ActionErrorHandler;
  finishCleanup(steps: (() => void)[], revision: "committed" | "rejected"): void;
};

type MountRuntime = Sources & {
  queryChanged?(): void;
  mountingPlan?: NodePlan;
  plan?: NodePlan;
  revisionMount?: { state?: Sources["state"]; changes: Map<string, Set<readonly string[]>>; affected: Set<() => void> };
  sharedState?: Set<string>;
  tracker?: ActionTracker;
  host: ViewHost;
  dependents: Record<keyof Sources, BindingIndex<SourceUse>>;
  collections: Set<{ plan: RepeatPlan<ComponentDefinition>; validate(items: unknown): void; update(): void }>;
  pendingUpdates: Set<() => void>;
  parent?: MountRuntime;
  view?: View;
  active: boolean;
};

type SourceUse = { instance: MountedInstance; prop: string; binding: Binding } | { argument: ActionArgument };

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
      const spec = parseViewSpec(input, registry.catalog);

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
  { state: initialState, data }: MountOptions,
): View {
  const host: ViewHost = {
    container, registry, onError: options.onError, finishCleanup, refreshing: false,
    copyValues: values => snapshotValues(values, spec.schemaVersion !== "1.2"),
  };
  const sources = createSources(spec, { state: initialState, data: host.copyValues(data ?? {}) });
  const hostData = sources.data;
  let queries = prepareQueries(spec, sources, registry);
  const runtime = createScope({ ...sources, data: queries?.withData(hostData) ?? hostData }, host);
  function startQueries() {
    runtime.queryChanged = queries && (() => queries!.update(runtime.state, patch => updateViewData(runtime, patch)));
    runtime.queryChanged?.();
  }
  let acceptedDefaults = structuredClone(runtime.state);
  const plan = planTree(spec.root, runtime, registry);

  let tree: MountedTree | undefined;
  let cleanupFailure: { error: unknown } | undefined;
  try {
    // Build the new tree before releasing the previous view.
    tree = mountScope(plan, runtime);
    const previous = activeViews.get(container);
    if (previous) {
      try { previous.unmount(); }
      catch (error) {
        if (previous.active) throw error;
        cleanupFailure = { error };
      }
    }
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

  let mountedTree = tree;
  function reportCleanupError(error: unknown, revision: "committed" | "rejected") {
    if (options.onCleanupError && runtime.view) {
      try { options.onCleanupError(error, { view: runtime.view, revision }); }
      catch (handlerError) { console.error("Unfol: onCleanupError handler threw.", handlerError); }
    } else {
      console.error(`Unfol: cleanup failed after a ${revision} revision.`, error);
    }
  }
  function finishCleanup(steps: (() => void)[], revision: "committed" | "rejected") {
    for (const step of steps) {
      try { step(); } catch (error) { reportCleanupError(error, revision); }
    }
  }
  const view: View = {
    get element() { return mountedTree.element; },
    get active() {
      return runtime.active;
    },
    updateSpec(input) {
      if (!runtime.active) return;
      if (runtime.host.refreshing) throw new Error("Cannot revise a view during a component update.");
      const next = parseViewSpec(input, registry.catalog);
      if (!sameView(spec, next)) throw new Error("An incremental revision requires the same view ID and schema 1.2.");
      const defaults = createSources(next, { state: initialState }).state;
      const state = revisionState(defaults, runtime.state, acceptedDefaults);
      const nextQueries = prepareQueries(next, { state, data: hostData }, registry);
      const previousData = runtime.data;
      const nextData = nextQueries?.withData(hostData) ?? hostData;
      const nextPlan = planTree(next.root, { state, data: nextData }, registry);
      const focus = captureFocus(container);
      const previousState = runtime.state;
      const previousTree = mountedTree;
      const revision: Revision = { undo: [], discard: [], onCommit: [], mounted: new WeakSet(), newTrees: new WeakSet(), updated: new WeakSet() };
      runtime.host.refreshing = true;
      runtime.host.revision = revision;
      try {
        try {
          runtime.state = state;
          runtime.data = nextData;
          mountedTree = reviseScope(runtime, nextPlan, revision, () => {
            if (nodeIdentity(spec.root, 0) === nodeIdentity(next.root, 0)) {
              mountedTree.revise(nextPlan, revision);
              return mountedTree;
            }
            const replacement = mountPlan(nextPlan, runtime, revision.discard);
            revision.discard.push(replacement.unmount);
            revision.onCommit.push(previousTree.unmount);
            return replacement;
          });
          if (mountedTree.element.parentNode !== container) container.replaceChildren(mountedTree.element);
        } catch (error) {
          runtime.state = previousState;
          runtime.data = previousData;
          mountedTree = previousTree;
          try {
            runAll(revision.undo.reverse());
            if (mountedTree.element.parentNode !== container) container.replaceChildren(mountedTree.element);
          } catch {
            // A host that also rejects its previous props cannot safely keep dispatching.
            revision.discard.push(unmount);
          }
          finishCleanup(revision.discard, "rejected");
          throw error;
        }
        queries?.close();
        queries = nextQueries;
        spec = next;
        acceptedDefaults = defaults;
        finishCleanup(revision.onCommit, "committed");
      } finally {
        runtime.host.revision = undefined;
        runtime.host.refreshing = false;
        focus();
      }
      startQueries();
    },
    updateData(patch) {
      if (!runtime.active) return;
      if (runtime.host.refreshing) throw new Error("Unfol: cannot update data during a component update.");
      const copy = host.copyValues(patch);
      queries?.checkData(copy);
      updateViewData(runtime, copy);
      if (queries) Object.assign(hostData, copy);
    },
    unmount() {
      if (!runtime.active) return;
      if (runtime.host.refreshing) throw new Error("Unfol: cannot unmount during a component update.");
      unmount();
    },
  };
  function unmount() {
    deactivate(runtime);
    queries?.close();
    try {
      mountedTree.unmount();
    } finally {
      if (activeViews.get(container) === view) activeViews.delete(container);
    }
  }
  runtime.view = view;
  activeViews.set(container, view);
  startQueries();
  if (cleanupFailure) reportCleanupError(cleanupFailure.error, "committed");
  return view;
}

function createScope(sources: Sources, host: ViewHost, parent?: MountRuntime): MountRuntime {
  return {
    ...sources, host, parent, active: true,
    dependents: { state: new BindingIndex(), data: new BindingIndex() }, pendingUpdates: new Set(), collections: new Set(),
  };
}

function deactivate(runtime: MountRuntime): void {
  runtime.active = false;
  runtime.tracker?.abort();
  runtime.tracker = undefined;
  runtime.pendingUpdates.clear();
  runtime.collections.clear();
  runtime.dependents.state.clear();
  runtime.dependents.data.clear();
}

function reviseScope(runtime: MountRuntime, plan: NodePlan, revision: Revision, revise: () => MountedTree): MountedTree {
  const status = runtime.tracker?.prepareRevision(runtime.state, () => trackedActionSlots(plan));
  if (status) {
    runtime.state = status.state;
    revision.onCommit.unshift(() => status.commit(runtime.state));
  }
  validateScopeConstraints(plan, runtime);
  runtime.mountingPlan = plan;
  const stage = runtime.revisionMount = { changes: new Map<string, Set<readonly string[]>>(), affected: new Set<() => void>() };
  runtime.sharedState = undefined;
  try {
    const tree = revise();
    for (const [slot, value] of status?.updates ?? []) {
      if (runtime.state[slot] !== value) writeActionStatus(runtime, value, slot);
    }
    // An initializer can change props on an earlier sibling. Use the same undo
    // journal for the final render so a later failure restores both state and DOM.
    while (stage.changes.size) {
      stage.affected.clear();
      for (const [key, paths] of stage.changes) {
        for (const fields of paths) {
          // A component can subscribe to an affected path after the write.
          runtime.dependents.state.visit(key, fields, use => {
            if ("instance" in use) stage.affected.add(use.instance.update);
          });
        }
      }
      stage.changes.clear();
      tree.revise(plan, revision);
    }
    const previousPlan = runtime.plan;
    revision.undo.push(() => { runtime.plan = previousPlan; });
    runtime.plan = plan;
    return tree;
  } finally {
    runtime.mountingPlan = undefined;
    runtime.revisionMount = undefined;
    runtime.sharedState = undefined;
  }
}

function mountScope(plan: NodePlan, runtime: MountRuntime, discardOnFailure?: (() => void)[]): MountedTree {
  runtime.mountingPlan = plan;
  let tree: MountedTree | undefined;
  try {
    validateScopeConstraints(plan, runtime);
    tree = mountPlan(plan, runtime, discardOnFailure);
    runtime.plan = plan;
    refresh(runtime);
    return tree;
  } catch (error) {
    if (tree && discardOnFailure) discardOnFailure.push(tree.unmount);
    else if (tree) {
      try { tree.unmount(); } catch { /* Preserve the refresh error. */ }
    }
    throw error;
  } finally { runtime.mountingPlan = undefined; }
}

function mountPlan(plan: NodePlan, runtime: MountRuntime, discardOnFailure?: (() => void)[]): MountedTree {
  let active = true;
  let currentLifetime: object | undefined;
  let renderedProps = resolveProps(plan, runtime);
  let paintedProps = renderedProps;
  let restored = false;
  function paint<T>(props: Record<string, unknown>, render: (props: Record<string, unknown>) => T): T {
    // State-bound objects can change in place, including when a later repaint fails.
    let accepted = props;
    for (const [prop, binding] of plan.bindings) {
      if (binding.source.kind === "state" && props[prop] !== null && typeof props[prop] === "object") {
        accepted = runtime.host.copyValues(props);
        break;
      }
    }
    const result = render(runtime.host.copyValues(props));
    paintedProps = accepted;
    return result;
  }
  function mountComponent(props: Record<string, unknown>, mayRestore = false) {
    const restoring = mayRestore && !restored && runtime.mountingPlan !== undefined;
    let mounting = true;
    const previous = currentLifetime;
    const lifetime = {};
    currentLifetime = lifetime;
    try {
      const component = paint(props, props => {
        const result = plan.component.mount({
          props,
          writeBinding: (prop, value) => {
            if (!active || lifetime !== currentLifetime) return;
            // A mount-only host can run its draft initializer again when receiving new props.
            const restore = mounting && restoring;
            const replay = mounting && !restoring && restored;
            writeBinding(plan, prop, value, runtime, restore ? "restore" : replay ? "replay" : undefined);
            if (restore) restored = true;
          },
          emit: event => { if (active && lifetime === currentLifetime) dispatch(plan, event, runtime); },
        });
        if (containsContainer(result.element, runtime.host.container)) {
          throw new Error("Unfol: a component cannot return the mount container or one of its ancestors.");
        }
        return result;
      });
      runtime.host.revision?.mounted.add(component);
      return component;
    } catch (error) {
      currentLifetime = previous;
      throw error;
    } finally { mounting = false; }
  }
  let mounted = mountComponent(renderedProps, true);
  const instance = {
    get plan() { return plan; },
    update() {
      const props = resolveProps(plan, runtime);
      if (mounted.update) {
        paint(props, next => mounted.update!(next));
        renderedProps = props;
      } else {
        // A data patch can reuse an array or object that the host rendered before it was mutated.
        const changed = Array.from(plan.bindings.keys()).some(key =>
          !Object.is(props[key], renderedProps[key]) || (props[key] !== null && typeof props[key] === "object"));
        if (!changed) return;
        const previous = mounted;
        const restoreFocus = captureFocus(previous.element, true);
        mounted = mountComponent(props, runtime.mountingPlan !== undefined);
        previous.element.replaceWith(mounted.element);
        arrangeChildren();
        renderedProps = props;
        runtime.host.finishCleanup([() => cleanup([], previous)], "committed");
        restoreFocus(mounted.element);
      }
    },
  };
  let children = new Map<string, MountedTree>();
  let collection: ReturnType<typeof createCollection> | undefined;

  const subscriptions: SourceUse[] = [];
  function subscribeUse(source: Binding["source"], use: SourceUse) {
    runtime.dependents[source.kind].add(source, use);
    subscriptions.push(use);
  }
  function subscribe() {
    for (const [prop, binding] of plan.inputs) {
      subscribeUse(binding.source, { instance, prop, binding });
    }
    for (const argument of plan.arguments) subscribeUse(argument.source, { argument });
  }

  function unsubscribe() {
    runtime.pendingUpdates.delete(instance.update);
    for (const use of subscriptions) {
      const source = "argument" in use ? use.argument.source : use.binding.source;
      runtime.dependents[source.kind].delete(source, use);
    }
    subscriptions.length = 0;
  }

  function arrangeChildren() {
    const firstRow = collection?.placeRows() ?? null;
    placeTrees(mounted.element, [...children.values()], firstRow);
  }

  const tree: MountedTree = {
    get element() { return mounted.element; },
    revise(next, revision) {
      const previous = { plan, mounted, renderedProps, paintedProps, restored, currentLifetime, children, collection };
      const wasPending = runtime.pendingUpdates.has(instance.update);
      let previousHostProps: Record<string, unknown> | undefined;
      // Keep the accepted instances alive until every sibling has revised successfully.
      revision.undo.push(() => {
        unsubscribe();
        ({ plan, mounted, renderedProps, paintedProps, restored, currentLifetime, children, collection } = previous);
        subscribe();
        if (wasPending) runtime.pendingUpdates.add(instance.update);
        if (previousHostProps) mounted.update!(runtime.host.copyValues(previousHostProps));
        arrangeChildren();
      });
      unsubscribe();
      plan = next;
      subscribe();
      const props = resolveProps(plan, runtime);
      const changed = wasPending || runtime.revisionMount?.affected.has(instance.update) || Object.keys(props).length !== Object.keys(renderedProps).length
        || Object.keys(props).some(key => !Object.is(props[key], renderedProps[key]));
      const restoreFocus = changed && !mounted.update ? captureFocus(mounted.element, true) : undefined;
      if (changed && mounted.update) {
        // Only restore the accepted render. Intermediate renders can reference mutable
        // draft state, and newly mounted hosts will be discarded on failure.
        if (!revision.mounted.has(mounted) && !revision.updated.has(mounted)) {
          previousHostProps = paintedProps;
          revision.updated.add(mounted);
        }
        paint(props, next => mounted.update!(next));
      } else if (changed) {
        const replacement = mountComponent(props, revision.newTrees.has(tree));
        revision.discard.push(() => cleanup([], replacement));
        mounted = replacement;
      }
      renderedProps = props;
      if (collection && previous.plan.repeat?.identity !== next.repeat?.identity) {
        revision.onCommit.push(collection.unmount);
        collection = undefined;
      } else if (collection && next.repeat) {
        collection.revise(next.repeat, revision);
      }
      children = new Map();
      for (const [index, childPlan] of next.children.entries()) {
        const key = nodeIdentity(childPlan.node, index);
        let child = previous.children.get(key);
        if (child) child.revise(childPlan, revision);
        else {
          child = mountPlan(childPlan, runtime, revision.discard);
          revision.discard.push(child.unmount);
        }
        children.set(key, child);
      }
      for (const [key, child] of previous.children) {
        if (!children.has(key)) revision.onCommit.push(child.unmount);
      }
      if (next.repeat && !collection) {
        collection = createCollection(() => mounted.element, next.repeat, runtime);
        revision.discard.push(collection.unmount);
        collection.update(revision.discard);
      }
      arrangeChildren();
      if (mounted !== previous.mounted) revision.onCommit.push(() => cleanup([], previous.mounted));
      if (restoreFocus) revision.onCommit.push(() => restoreFocus(mounted.element));
    },
    unmount() {
      if (!active) return;
      active = false;
      unsubscribe();
      cleanup([...children.values(), ...(collection ? [collection] : [])], mounted);
    },
  };
  runtime.host.revision?.newTrees.add(tree);
  try {
    subscribe();
    if (restored) {
      const current = resolveProps(plan, runtime);
      if ([...plan.bindings.keys()].some(key => !Object.is(current[key], renderedProps[key]) || typeof current[key] === "object")) {
        runtime.pendingUpdates.add(instance.update);
      }
    }
    for (const [index, childPlan] of plan.children.entries()) {
      const child = mountPlan(childPlan, runtime, discardOnFailure);
      children.set(nodeIdentity(childPlan.node, index), child);
      mounted.element.append(child.element);
    }
    if (plan.repeat) {
      collection = createCollection(() => mounted.element, plan.repeat, runtime);
      collection.update(discardOnFailure);
    }
  } catch (error) {
    if (discardOnFailure) discardOnFailure.push(tree.unmount);
    else {
      try { tree.unmount(); } catch { /* Preserve the mount error. */ }
    }
    throw error;
  }

  return tree;
}

function moveElement(parent: Element, element: Element, before: Element | null) {
  if (element.parentNode === parent && "moveBefore" in parent && typeof parent.moveBefore === "function") parent.moveBefore(element, before);
  else parent.insertBefore(element, before);
}

function placeTrees(parent: Element, trees: readonly MountedTree[], before: Element | null): Element | null {
  for (let i = trees.length - 1; i >= 0; i--) {
    const element = trees[i]!.element;
    if (element.parentNode !== parent || element.nextElementSibling !== before) moveElement(parent, element, before);
    before = element;
  }
  return before;
}

function createCollection(parent: () => Element, plan: RepeatPlan<ComponentDefinition>, owner: MountRuntime) {
  const rows = new Map<string, { scope: MountRuntime; tree: MountedTree }>();
  function remove(id: string) {
    const row = rows.get(id)!;
    rows.delete(id);
    deactivate(row.scope);
    row.tree.unmount();
  }
  let ordered: MountedTree[] = [];
  function placeRows() { return placeTrees(parent(), ordered, null); }
  const collection = {
    get plan() { return plan; },
    placeRows,
    validate(items: unknown) {
      const records = resolveRows(plan, items);
      if (!plan.template.hasConstraints) return;
      for (const [id, record] of records) {
        const current = rows.get(id)?.scope;
        if (current) validateDataConstraints(current, record);
        else validateRecord(plan.template, "data", { state: plan.state, data: record }, `${plan.path}[${id}]`, true);
      }
    },
    revise(next: RepeatPlan<ComponentDefinition>, revision: Revision) {
      const previous = plan;
      revision.undo.push(() => { plan = previous; });
      plan = next;
      for (const [id, row] of rows) {
        const previousState = row.scope.state;
        const state = revisionState(structuredClone(next.state), previousState, previous.state);
        validateRecord(next.template, "state", { state, data: row.scope.data }, `${next.path}[${id}]`);
        revision.undo.push(() => { row.scope.state = previousState; });
        row.scope.state = state;
        reviseScope(row.scope, next.template, revision, () => {
          row.tree.revise(next.template, revision);
          return row.tree;
        });
      }
    },
    update(discardOnFailure?: (() => void)[]) {
      const data = keyedRecords(readSource(plan.source, owner).value, plan.key, plan.path);
      const nextOrder: MountedTree[] = [];
      for (const [id, record] of data) {
        let row = rows.get(id);
        if (row) {
          updateViewData(row.scope, record);
        } else {
          const scope = createScope({ state: structuredClone(plan.state), data: Object.assign(Object.create(null), record) },
            owner.host, owner);
          try {
            row = { scope, tree: mountScope(plan.template, scope, discardOnFailure) };
          } catch (error) {
            deactivate(scope);
            throw error;
          }
          rows.set(id, row);
        }
        nextOrder.push(row.tree);
      }
      for (const id of rows.keys()) if (!data.has(id)) remove(id);
      ordered = nextOrder;
      placeRows();
    },
    unmount() {
      owner.collections.delete(collection);
      owner.pendingUpdates.delete(collection.update);
      ordered = [];
      runAll(Array.from(rows.keys(), id => () => remove(id)));
    },
  };
  owner.collections.add(collection);
  return collection;
}

function runAll(steps: readonly (() => void)[]): void {
  let firstError: { value: unknown } | undefined;
  for (const step of steps) {
    try { step(); } catch (error) { firstError ??= { value: error }; }
  }
  if (firstError) throw firstError.value;
}

/** Children clean up before their parent; the element is removed either way. */
function cleanup(children: readonly { unmount(): void }[], mounted: MountedComponent): void {
  runAll([...children.map(child => () => child.unmount()), () => mounted.unmount?.(), () => mounted.element.remove()]);
}

function writeBinding(
  plan: NodePlan,
  prop: string,
  value: unknown,
  runtime: MountRuntime,
  initializer?: "restore" | "replay",
): void {
  for (let scope: MountRuntime | undefined = runtime; scope; scope = scope.parent) {
    if (!scope.active) return;
  }
  if (runtime.host.refreshing && !initializer) throw new Error("Unfol: cannot write a binding during a component update.");

  const input = value !== null && typeof value === "object" ? runtime.host.copyValues({ value }).value : value;
  const source = editableBinding(plan, prop, input);
  applyStateWrite(runtime, source, input, initializer === "replay");
}

function collectUpdates(runtime: MountRuntime, kind: keyof Sources, key: string, value: unknown, affected: Set<() => void>,
  fields: readonly string[] = []) {
  runtime.dependents[kind].visit(key, fields, use => {
    if ("argument" in use) actionArgumentValue(use.argument, value);
    else {
      assertDataBindingValue(use.instance.plan, use.prop, use.binding, value);
      affected.add(use.instance.update);
    }
  });
}

const wholeStateKey: readonly string[] = [];

function visitStateChange(runtime: MountRuntime, source: BindingPath, visit: (key: string, fields: readonly string[]) => void): void {
  if (source.fields.length && (runtime.sharedState ??= sharedStateKeys(runtime.state)).has(source.key)) {
    // Aliases can put the same edited property under more than one state route.
    for (const key of runtime.sharedState) visit(key, wholeStateKey);
  } else visit(source.key, source.fields);
}

function applyStateWrite(runtime: MountRuntime, source: BindingPath, value: unknown, replay = false, rollbackOnFailure = true): void {
  const { key, fields } = source;
  const stage = runtime.revisionMount;
  // All initializers in a revision write to one private candidate graph.
  const state = stage ? stage.state ??= structuredClone(runtime.state) : runtime.state;
  const target = fields.length ? fieldTarget(state[key], fields) : { owner: state, key };
  const oldValue = target.owner[target.key];
  if (Object.is(oldValue, value) && !replay) {
    if (!runtime.mountingPlan) refresh(runtime);
    return;
  }
  if (fields.length) runtime.sharedState ??= sharedStateKeys(state);
  const affected = new Set<() => void>();
  const routes: [string, readonly string[]][] = [];
  target.owner[target.key] = value;
  try {
    const plan = runtime.mountingPlan ?? runtime.plan;
    visitStateChange(runtime, source, (key, fields) => {
      if (runtime.mountingPlan) validateStateBindings(runtime.mountingPlan, key, state[key], fields);
      // Record aliases while this write can still reach them, before later edits detach them.
      if (stage || plan?.hasConstraints) routes.push([key, fields]);
      if (!stage) collectUpdates(runtime, "state", key, state[key], affected, fields);
    });
    if (plan?.hasConstraints) validateScopeConstraints(plan, { state, data: runtime.data }, { kind: "state", paths: routes });
  } catch (error) {
    target.owner[target.key] = oldValue;
    throw error;
  }
  if (replay) {
    target.owner[target.key] = oldValue;
    return;
  }
  runtime.state = state;
  if (typeof value === "object" || typeof oldValue === "object") runtime.sharedState = undefined;
  if (stage) {
    for (const [key, fields] of routes) {
      const paths = stage.changes.get(key);
      if (paths) paths.add(fields);
      else stage.changes.set(key, new Set([fields]));
    }
  }
  publishUpdates(runtime, affected, rollbackOnFailure ? () => {
    target.owner[target.key] = oldValue;
    runtime.sharedState = undefined;
  } : undefined);
}

function publishUpdates(runtime: MountRuntime, affected: Set<() => void>, rollback?: () => void) {
  for (const update of affected) runtime.pendingUpdates.add(update);
  if (runtime.mountingPlan) return;
  try { refresh(runtime); }
  catch (error) {
    rollback?.();
    for (const update of affected) runtime.pendingUpdates.add(update);
    // Retry with the restored state, or with authoritative action status.
    try { refresh(runtime); } catch { throw error; }
    if (rollback) throw error;
  }
  runtime.queryChanged?.();
}

function writeActionStatus(runtime: MountRuntime, status: string, slot: string): void {
  if (runtime.active && Object.hasOwn(runtime.state, slot) && typeof runtime.state[slot] === "string") {
    applyStateWrite(runtime, { kind: "state", key: slot, fields: [] }, status, false, false);
  }
}

function dispatch(plan: NodePlan, event: string, runtime: MountRuntime): void {
  // A failed refresh can leave the DOM behind the committed data until a retry succeeds.
  let root = runtime;
  for (let scope: MountRuntime | undefined = runtime; scope; scope = scope.parent) {
    if (!scope.active || scope.host.refreshing || scope.pendingUpdates.size > 0) return;
    root = scope;
  }

  const patch = plan.node.on?.[event]?.patch;
  if (patch) {
    const target = patch.scope === "view" ? root : runtime;
    if (!target.plan || !root.view || root.host.revision) return;
    try {
      const next = prepareStatePatch(patch, runtime, target, target.plan, runtime !== root);
      const affected = new Set<() => void>();
      for (const key of next.keys) collectUpdates(target, "state", key, next.state[key], affected);
      const previous = target.state;
      target.state = next.state;
      target.sharedState = undefined;
      publishUpdates(target, affected, () => { target.state = previous; });
    } catch (error) { reportActionError(runtime, root.view, "state.patch", error); }
    return;
  }

  if (plan.node.on?.[event]?.setState) {
    try {
      const write = resolveLocalStateWrite(plan.node, event, runtime.state, plan.path);
      if (write) applyStateWrite(runtime, write.target, write.value);
    } catch (error) {
      if (root.view) reportActionError(runtime, root.view, "state.set", error);
    }
    return;
  }

  const invocation = resolveAction(plan, event, runtime, runtime.host.registry.actions);
  if (!invocation) return;
  const { name, action } = invocation;
  const view = root.view;
  if (!view) throw new Error("Unfol: cannot dispatch an action before the view is mounted.");

  try {
    const args = runtime.host.copyValues(invocation.args);
    const slot = invocation.status;
    const { run, policy } = actionDefinition(action);
    const invoke = (...context: [] | [ActionContext]) => checkActionResult(run(args, view, ...context), invocation.resultShape, invocation.path);
    const result = slot ? (runtime.tracker ??= new ActionTracker()).run(slot, name, args,
      invoke,
      (status, slot) => { if (view.active) writeActionStatus(runtime, status, slot); }, invocation.identity, policy,
    ) : invoke();
    if (result) {
      void Promise.resolve(result).catch((error) => reportActionError(runtime, view, name, error));
    }
  } catch (error) {
    reportActionError(runtime, view, name, error);
  }
}

function reportActionError(runtime: MountRuntime, view: View, action: string, error: unknown): void {
  if (!runtime.active || !view.active) return;

  if (runtime.host.onError) {
    try {
      runtime.host.onError(error, { action, view });
    } catch (hostError) {
      console.error("Unfol: onError handler threw.", hostError);
    }
    return;
  }

  console.error(`Unfol: action "${action}" failed.`, error);
}

function validateDataConstraints(runtime: MountRuntime, patch: Sources["data"], affected?: Set<() => void>) {
  if (runtime.plan?.hasConstraints) validateScopeConstraints(runtime.plan, {
    state: runtime.state, data: runtime.parent ? patch : { ...runtime.data, ...patch },
  }, runtime.parent ? undefined : { kind: "data", paths: Object.keys(patch).map(key => [key, []]) });
  for (const collection of runtime.collections) {
    if (!Object.hasOwn(patch, collection.plan.source.key)) continue;
    collection.validate(readSource(collection.plan.source, { data: patch, state: {} }).value);
    affected?.add(collection.update);
  }
}

function updateViewData(runtime: MountRuntime, patch: Record<string, unknown>): void {
  const entries = Object.entries(patch);
  const affected = new Set<() => void>();
  for (const [key, value] of entries) {
    if (runtime.parent && (value === null || typeof value !== "object") && Object.is(value, runtime.data[key])) continue;
    collectUpdates(runtime, "data", key, value, affected);
  }
  validateDataConstraints(runtime, patch, affected);
  // Collection updates supply a complete record for each retained key.
  if (runtime.parent) runtime.data = Object.create(null);
  for (const [key, value] of entries) runtime.data[key] = value;
  for (const instance of affected) runtime.pendingUpdates.add(instance);
  refresh(runtime);
}

function refresh(runtime: MountRuntime): void {
  const previous = runtime.host.refreshing;
  runtime.host.refreshing = true;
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
    runtime.host.refreshing = previous;
  }
}

function resolveContainer(target: string | Element): Element {
  const container = typeof target === "string" ? document.querySelector(target) : target;
  if (!container) throw new Error(`Unfol: container "${target}" was not found.`);
  return container;
}

function containsContainer(element: Element, container: Element): boolean {
  let node = container;
  while (!element.contains(node)) {
    const root = node.getRootNode();
    if (root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE || !("host" in root)) return false;
    node = (root as ShadowRoot).host;
  }
  return true;
}
