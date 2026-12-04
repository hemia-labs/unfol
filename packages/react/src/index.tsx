"use client";

import { Component, memo, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ActionTracker, sharedStateKeys, replaceField, assertCatalogVersion, captureFocus, createSources, editableBinding, keyedRecords, nodeIdentity, parseViewSpec,
  planTree, readSource, resolveAction, resolveProps, revisionState, sameView, snapshotValues, trackedActionSlots, validateRecord, validateStateBindings,
  type ActionContext, type ActionPolicy, type Binding, type CatalogVersion, type ComponentContract, type NodePlan,
} from "@unfol/runtime/view-model";

type Values = Record<string, unknown>;

export type ReactComponentContext = {
  props: Values;
  children: ReactNode;
  writeBinding(prop: string, value: unknown): void;
  emit(event: string): void;
};

export type ReactComponentDefinition = ComponentContract & {
  render(context: ReactComponentContext): ReactNode;
};

export type ReactActionHandler = (args: Values, context?: ActionContext) => void | Promise<void>;

/** Host policy for a registered React action. Plain function registrations are not cancellable and stay retryable. */
export type ReactActionDefinition = ActionPolicy & { run: ReactActionHandler };
export type ReactActionRegistration = ReactActionHandler | ReactActionDefinition;

export type UnfolViewProps = {
  catalog?: CatalogVersion;
  spec: unknown;
  components: Readonly<Record<string, ReactComponentDefinition>>;
  actions?: Readonly<Record<string, ReactActionRegistration>>;
  initialState?: Values;
  onInvalidSpec?(error: unknown): void;
  data?: Values;
  onError?(error: unknown, context: { action: string }): void;
};

export function defineReactComponent(definition: ReactComponentDefinition): ReactComponentDefinition {
  return definition;
}

function createView(input: unknown, initialState: Values | undefined, generation: number, catalog?: CatalogVersion) {
  const spec = parseViewSpec(input, catalog);
  const { state: initial } = createSources(spec, { state: initialState });
  const copyValues = spec.schemaVersion === "1.2" ? snapshotValues : (values: Values) => values;
  return { input, spec, generation, defaults: initial, store: createState(initial), copyValues };
}

type ActiveActions = Pick<UnfolViewProps, "onError"> & { writeStatus(slot: string, value: string): void };
type ActionLifetime = {
  tracker: ActionTracker;
  current: ActiveActions | null;
  arm?: () => void;
  watch?: () => void;
  idle?: () => void;
};

function hasCancellableAction(actions: UnfolViewProps["actions"]): boolean {
  return !!actions && Object.values(actions).some(action =>
    typeof action === "object" && action !== null && action.cancellable === true);
}

function createState(initial: Values, lifetime: ActionLifetime = { tracker: new ActionTracker(), current: null }) {
  let state = initial;
  let shared: Set<string> | undefined;
  const listeners = new Set<() => void>();
  function publish(next: Values) {
    state = next;
    for (const listener of listeners) listener();
  }

  return {
    initial, lifetime,
    getState: () => state,
    getInitialState: () => initial,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    writeStatus(key: string, value: string) {
      if (!Object.is(state[key], value)) publish({ ...state, [key]: value });
    },
    edit(plan: Plan, source: Binding["source"], value: unknown) {
      const { key, fields } = source;
      if (!fields.length && Object.is(state[key], value)) return;
      let next: Values;
      if (fields.length && (shared ??= sharedStateKeys(state)).has(key)) {
        // Clone across state keys when other routes can reach the same edited object.
        next = replaceField(state, [key, ...fields], value) as Values;
        for (const name of shared) validateStateBindings(plan, name, next[name]);
      } else {
        const branch = replaceField(state[key], fields, value);
        validateStateBindings(plan, key, branch, fields);
        next = { ...state, [key]: branch };
      }
      if (typeof value === "object") shared = undefined;
      publish(next);
    },
  };
}

const emptyData: Values = {};

function sameRecord<T>(a: Readonly<Record<string, T>> | undefined, b: Readonly<Record<string, T>> | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(key => Object.hasOwn(b, key) && a[key] === b[key]);
}

// Reuse an unchanged row subtree without mistaking a structurally equal but
// distinct value for a change. Unsupported container types fall back to a
// render, which keeps the optimization conservative.
function sameData(
  a: unknown, b: unknown,
  forward = new Map<object, object>(), backward = new Map<object, object>(),
): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const prior = forward.get(a);
  if (prior) return prior === b;
  // A shared reference in one graph cannot match two separate objects in the
  // other. Preserve the alias structure so arguments keep their identity.
  const reverse = backward.get(b);
  if (reverse) return reverse === a;
  forward.set(a, b);
  backward.set(b, a);
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Date) return b instanceof Date && Object.is(a.getTime(), b.getTime());
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(b, key) || !sameData((a as unknown as Values)[key], (b as unknown as Values)[key], forward, backward)) return false;
    }
    return true;
  }
  // Reusing a row keeps the accepted buffer identity. A view can expose the
  // same visible bytes over a different buffer, so binary values always render
  // a fresh row unless the whole value is the same reference.
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return false;
  if (a instanceof ArrayBuffer || b instanceof ArrayBuffer) return false;
  const prototype = Object.getPrototypeOf(a);
  if (prototype !== null && prototype !== Object.prototype) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(b, key) || !sameData((a as Values)[key], (b as Values)[key], forward, backward)) return false;
  }
  return true;
}

type Store = ReturnType<typeof createState>;
type PreparedScope = { store: Store; status: ReturnType<ActionTracker["prepareRevision"]> };
type PreparedRow = { store: Store; data: Values; tree: PreparedNode };
type PreparedNode = { plan: Plan; children: Map<string, PreparedNode>; rows?: Map<string, PreparedRow> };

function reviseStore(store: Store, previousDefaults: Values, defaults: Values) {
  const current = store.getState();
  const state = revisionState(defaults, current, previousDefaults);
  return state === current ? store : createState(state, store.lifetime);
}

function prepareScope(store: Store, plan: Plan, scopes: PreparedScope[]) {
  const status = store.lifetime.tracker.prepareRevision(store.getState(), () => trackedActionSlots(plan));
  if (status.state !== store.getState()) store = createState(status.state, store.lifetime);
  scopes.push({ store, status });
  return store;
}

function collectRowStores(node: PreparedNode, stores: Store[]): void {
  for (const child of node.children.values()) collectRowStores(child, stores);
  for (const row of node.rows?.values() ?? []) {
    stores.push(row.store);
    collectRowStores(row.tree, stores);
  }
}

// Row state belongs to the logical view tree, including when a host replaces its React subtree.
function prepareNode(plan: Plan, data: Values, scopes: PreparedScope[], stores: Store[], previous?: PreparedNode): PreparedNode {
  const children = new Map<string, PreparedNode>();
  for (const [index, child] of plan.children.entries()) {
    const key = nodeIdentity(child.node, index);
    children.set(key, prepareNode(child, data, scopes, stores, previous?.children.get(key)));
  }
  const repeat = plan.repeat;
  if (!repeat) return { plan, children };
  const prior = previous?.plan.repeat;
  const reusable = previous?.plan === plan;
  const rows = new Map<string, PreparedRow>();
  for (const [id, item] of keyedRecords(readSource(repeat.source, { data, state: emptyData }).value, repeat.key, repeat.path)) {
    const old = prior?.identity === repeat.identity ? previous?.rows?.get(id) : undefined;
    // A data-only update keeps the plan and the unchanged row's accepted subtree.
    if (old && reusable && sameData(old.data, item)) {
      rows.set(id, old);
      stores.push(old.store);
      collectRowStores(old.tree, stores);
      continue;
    }
    let store = old?.store;
    if (!store || !prior) store = createState(structuredClone(repeat.state));
    else if (prior.state !== repeat.state) store = reviseStore(store, prior.state, structuredClone(repeat.state));
    if (old) validateRecord(repeat.template, "state", { state: store.getState(), data: item }, `${repeat.path}[${id}]`);
    store = prepareScope(store, repeat.template, scopes);
    stores.push(store);
    rows.set(id, { store, data: item, tree: prepareNode(repeat.template, item, scopes, stores, old?.tree) });
  }
  return { plan, children, rows };
}

type Frame = {
  view: ReturnType<typeof createView>;
  tree: PreparedNode;
  data: Values;
  inputData: Values;
  components: UnfolViewProps["components"];
  actions: UnfolViewProps["actions"];
  scopes: PreparedScope[];
  stores: Store[];
};

function prepareView(props: UnfolViewProps, previous?: Frame): Frame {
  let view = previous?.view;
  if (!view || view.input !== props.spec) {
    view = createView(props.spec, props.initialState, previous ? previous.view.generation + 1 : 0, props.catalog);
    if (previous && sameView(previous.view.spec, view.spec)) {
      const old = previous.view;
      view.generation = old.generation;
      view.store = reviseStore(old.store, old.defaults, view.defaults);
    }
  } else {
    assertCatalogVersion(view.spec, props.catalog);
  }
  const { data: inputData = emptyData, components, actions } = props;
  const data = previous?.inputData === inputData && previous.view.spec.schemaVersion === view.spec.schemaVersion
    ? previous.data : view.copyValues(inputData);
  const validated = planTree(view.spec.root, { state: view.store.getState(), data }, { components, actions });
  const reusable = !!previous && previous.view.input === props.spec
    && sameRecord(previous.components, components) && sameRecord(previous.actions, actions);
  const plan = reusable ? previous.tree.plan : validated;
  const priorTree = previous?.view.generation === view.generation &&
    nodeIdentity(previous.tree.plan.node, 0) === nodeIdentity(plan.node, 0) ? previous.tree : undefined;
  const scopes: PreparedScope[] = [];
  const stores: Store[] = [];
  const store = prepareScope(view.store, plan, scopes);
  if (store !== view.store) view = { ...view, store };
  stores.push(store);
  const tree = prepareNode(plan, data, scopes, stores, priorTree);
  return { view, tree, actions, components, inputData, data, scopes, stores };
}

type Rejection = { error: unknown };

function sameInputs(a: UnfolViewProps, b: UnfolViewProps) {
  return a.spec === b.spec && a.data === b.data && a.components === b.components
    && a.actions === b.actions && a.catalog === b.catalog && a.initialState === b.initialState;
}

export function UnfolView(props: UnfolViewProps) {
  const [attempt, setAttempt] = useState(() => ({
    frame: prepareView(props), inputs: props, rejection: undefined as Rejection | undefined,
  }));
  const { frame, inputs, rejection } = attempt;
  const notified = useRef<{ spec: unknown; error: unknown } | null>(null);
  useLayoutEffect(() => {
    if (!rejection) return;
    const { error } = rejection;
    const previous = notified.current;
    if (previous && previous.spec === inputs.spec && (Object.is(previous.error, error) ||
      (previous.error instanceof Error && error instanceof Error && previous.error.message === error.message))) return;
    notified.current = { spec: inputs.spec, error };
    props.onInvalidSpec?.(error);
  }, [inputs, rejection, props.onInvalidSpec]);
  function prepare(previous: Frame) {
    try {
      setAttempt({ frame: prepareView(props, previous), inputs: props, rejection: undefined });
    } catch (error) {
      if (previous.view.spec.schemaVersion !== "1.2") throw error;
      setAttempt({ frame: previous, inputs: props, rejection: { error } });
    }
  }
  if (!sameInputs(inputs, props)) {
    prepare(frame);
    return null;
  }
  return <RevisionBoundary frame={frame} onError={props.onError}
    onRetry={prepare}
    onCommit={() => { if (!rejection) notified.current = null; }}
    onReject={(accepted, error) => setAttempt({ frame: accepted, inputs, rejection: { error } })} />;
}

type BoundaryProps = Pick<UnfolViewProps, "onError"> & {
  frame: Frame;
  onCommit(): void;
  onReject(accepted: Frame, error: unknown): void;
  onRetry(accepted: Frame): void;
};

type BoundaryState = { failure: Rejection | null; accepted: Frame | null; markerReady: boolean };

class RevisionBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failure: null, accepted: null, markerReady: false };
  private active?: Frame;
  private marker?: HTMLTemplateElement;
  private watched?: MutationObserver;
  private hidden = false;
  private wantMarker = false;
  private wantWatch = false;

  static getDerivedStateFromError(error: unknown) { return { failure: { error } }; }
  componentDidCatch(error: unknown) {
    this.props.onReject(this.state.accepted!, error);
    this.setState({ failure: null });
  }
  private confirmFrame() {
    const { frame } = this.props;
    if (frame === this.state.accepted) {
      this.activate(frame);
      return;
    }
    const current = () => frame.scopes.every(({ status }) => status.isCurrent());
    // Child layout errors enqueue recovery before this update. Keep the last good frame in that batch.
    this.setState(state => state.failure || !current() ? null : { accepted: frame }, () => {
      if (this.props.frame !== frame || this.state.failure || this.active === frame) return;
      if (this.state.accepted !== frame) {
        // A submission can settle while React is preparing the new tree.
        if (this.state.accepted && !current()) this.props.onRetry(this.state.accepted);
        return;
      }
      for (const { store, status } of frame.scopes) status.commit(store.getState());
      this.activate(frame);
      this.props.onCommit();
    });
  }
  private activate(frame?: Frame) {
    const nextTrackers = new Set((frame?.stores ?? []).map(store => store.lifetime.tracker));
    for (const store of this.active?.stores ?? []) {
      store.lifetime.current = null;
      if (!nextTrackers.has(store.lifetime.tracker)) {
        // Disposed views and removed keyed rows cancel host work they declared cancellable.
        store.lifetime.arm = undefined;
        store.lifetime.watch = undefined;
        store.lifetime.idle = undefined;
        store.lifetime.tracker.abort();
      }
    }
    this.active = frame;
    if (!frame) {
      this.watched?.disconnect();
      this.watched = undefined;
      this.wantMarker = false;
      this.wantWatch = false;
    }
    const report = this.props.onError;
    for (const store of frame?.stores ?? []) {
      function writeStatus(slot: string, value: string) {
        const state = store.getState();
        if (Object.hasOwn(state, slot) && typeof state[slot] === "string") store.writeStatus(slot, value);
      }
      // Defer host errors until a possible unmount has closed the view. Hidden
      // Activity content remains active, so its failures still reach the host.
      const onError = report ? (error: unknown, context: { action: string }) => {
        setTimeout(() => {
          const removed = this.hidden && (!this.marker || (!this.marker.isConnected && this.marker.parentNode === null));
          if (!this.active?.stores.includes(store) || removed) return;
          try {
            this.props.onError?.(error, context);
          } catch (hostError) {
            console.error("Unfol: onError handler threw.", hostError);
          }
        }, 0);
      } : undefined;
      store.lifetime.current = { onError, writeStatus };
      store.lifetime.arm = () => this.ensureMarker();
      store.lifetime.watch = () => this.ensureWatched();
      store.lifetime.idle = () => this.idle();
    }
    if (frame) this.idle();
  }
  shouldComponentUpdate(next: BoundaryProps, state: BoundaryState) {
    return next.frame !== this.props.frame || next.onError !== this.props.onError ||
      state.failure !== this.state.failure || state.markerReady !== this.state.markerReady;
  }
  componentDidMount() {
    this.hidden = false;
    this.confirmFrame();
    // Install the marker before the first interaction when this view can cancel work.
    if (hasCancellableAction(this.props.frame.actions)) this.ensureMarker();
    if (this.wantMarker) this.ensureMarker();
    if (this.wantWatch) this.ensureWatched();
  }
  componentWillUnmount() {
    // React calls this hook when Suspense or Activity hides a tree too. Mark the
    // view as hidden; the observer below decides whether it was actually removed.
    this.hidden = true;
  }
  private attachMarker = (element: HTMLTemplateElement | null) => {
    if (!element) return;
    this.marker = element;
    if (this.wantWatch) this.ensureWatched();
  };
  private ensureMarker() {
    this.wantMarker = true;
    if (!this.marker && !this.state.markerReady) this.setState({ markerReady: true });
  }
  private ensureWatched() {
    this.wantWatch = true;
    this.ensureMarker();
    const marker = this.marker;
    if (!marker) return;
    if (this.watched) return;
    const observer = new MutationObserver(() => {
      if (!this.active) {
        observer.disconnect();
        return;
      }
      // A hidden tree is removed from React without another lifecycle call. A
      // visible or hidden container can be moved without unmounting, so only a
      // hidden marker removed from its parent counts as disposal.
      if (this.hidden && !marker.isConnected && marker.parentNode === null) this.activate(undefined);
    });
    this.watched = observer;
    const parent = marker.parentNode;
    if (parent) observer.observe(parent, { childList: true });
    const root = marker.getRootNode();
    if (root instanceof Node) observer.observe(root, { childList: true, subtree: true });
  }
  private idle() {
    if (!this.active) return;
    if (this.active.stores.some(store => store.lifetime.tracker.hasPendingCancellable())) return;
    this.watched?.disconnect();
    this.watched = undefined;
    this.wantWatch = false;
  }
  getSnapshotBeforeUpdate(previous: BoundaryProps) {
    return previous.frame.view.input !== this.props.frame.view.input ? captureFocus(document) : null;
  }
  componentDidUpdate(previous: BoundaryProps, _state: BoundaryState, restore: (() => void) | null) {
    if (hasCancellableAction(this.props.frame.actions)) this.ensureMarker();
    if (!this.state.failure && previous.frame !== this.props.frame) this.confirmFrame();
    else if (previous.onError !== this.props.onError) this.activate(this.active);
    restore?.();
  }
  render() {
    let frame = this.props.frame;
    if (this.state.failure) {
      const { accepted } = this.state;
      if (!accepted || accepted === frame || accepted.view.spec.schemaVersion !== "1.2") throw this.state.failure.error;
      frame = accepted;
    }
    return <>
      <RenderScope key={frame.view.generation} store={frame.view.store} tree={frame.tree}
        data={frame.data} actions={frame.actions} copyValues={frame.view.copyValues} />
      {this.state.markerReady && <template ref={this.attachMarker} />}
    </>;
  }
}

export type UnfolCollectionProps = Omit<UnfolViewProps, "data"> & {
  items: readonly Values[];
  keyField: string;
};

/** One view per record. Its data follows the record and its state follows the key. */
export function UnfolCollection({ items, keyField, ...view }: UnfolCollectionProps) {
  return <>{Array.from(keyedRecords(items, keyField), ([identity, item]) =>
    <UnfolView key={identity} {...view} data={item} />)}</>;
}

type ScopeProps = Pick<Frame, "data" | "actions"> & { store: Store; tree: PreparedNode; copyValues(values: Values): Values };
type Plan = NodePlan<ReactComponentDefinition>;

const RenderScope = memo(function RenderScope(props: ScopeProps) {
  const { store, tree } = props;
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getInitialState);
  return <RenderNode key={nodeIdentity(tree.plan.node, 0)} {...props} state={state} scopePlan={tree.plan} />;
}, (previous, next) => previous.store === next.store && previous.tree === next.tree && previous.data === next.data &&
  previous.copyValues === next.copyValues && sameRecord(previous.actions, next.actions));

type RenderNodeProps = ScopeProps & { state: Values; scopePlan: Plan };

function RenderNode({ tree, state, scopePlan, store, data, actions, copyValues }: RenderNodeProps) {
  const { plan } = tree;
  const committed = useRef<(Omit<ScopeProps, "tree"> & { plan: Plan; scopePlan: Plan }) | null>(null);
  useLayoutEffect(() => {
    committed.current = { data, actions, plan, scopePlan, store, copyValues };
    return () => { committed.current = null; };
  }, [data, actions, plan, scopePlan, store, copyValues]);

  const children = Array.from(tree.children, ([key, child]) =>
    <RenderNode key={key} tree={child} state={state} scopePlan={scopePlan} store={store} data={data} actions={actions} copyValues={copyValues} />);
  if (tree.rows) {
    for (const [id, row] of tree.rows) {
      children.push(<RenderScope key={JSON.stringify([plan.repeat!.identity, id])} {...row} actions={actions} copyValues={copyValues} />);
    }
  }

  return plan.component.render({
    props: copyValues(resolveProps(plan, { state, data })),
    children,
    writeBinding(prop, value) {
      const current = committed.current;
      if (!current) return;
      const input = value !== null && typeof value === "object" ? current.copyValues({ value }).value : value;
      const source = editableBinding(current.plan, prop, input);
      current.store.edit(current.scopePlan, source, input);
    },
    emit(event) {
      const current = committed.current;
      if (!current) return;
      const { store } = current;
      const invocation = resolveAction(current.plan, event, { state: store.getState(), data: current.data }, current.actions);
      if (!invocation) return;
      const { name, action } = invocation;
      try {
        const args = current.copyValues(invocation.args);
        const slot = invocation.status;
        const definition = typeof action === "function"
          ? { run: action, policy: { cancellable: false, retryable: true } }
          : { run: action.run.bind(action), policy: { cancellable: action.cancellable === true, retryable: action.retryable !== false } };
        const cancellable = slot !== undefined && definition.policy.cancellable;
        if (cancellable) store.lifetime.watch?.();
        else store.lifetime.arm?.();
        const result = slot ? store.lifetime.tracker.run(slot, name, args, context => definition.run(args, context),
          (status, slot) => store.lifetime.current?.writeStatus(slot, status), invocation.identity, definition.policy) : definition.run(args);
        if (result) {
          const settled = Promise.resolve(result).catch(error => reportError(store, error, name));
          if (cancellable) void settled.finally(() => store.lifetime.idle?.());
          else void settled;
        }
      } catch (error) {
        store.lifetime.idle?.();
        reportError(store, error, name);
      }
    },
  });
}

function reportError(store: Store, error: unknown, action: string) {
  const current = store.lifetime.current;
  if (!current) return;
  if (current.onError) {
    try {
      current.onError(error, { action });
    } catch (hostError) {
      console.error("Unfol: onError handler threw.", hostError);
    }
    return;
  }
  console.error(`Unfol: action "${action}" failed.`, error);
}
