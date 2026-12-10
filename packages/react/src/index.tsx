"use client";

import { Component, createContext, memo, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ActionTracker, sharedStateKeys, replaceField, assertCatalogVersion, captureFocus, checkActionResult, createSources, editableBinding, keyedRecords, nodeIdentity, parseViewSpec,
  planTree, prepareQueries, prepareStatePatch, readSource, resolveAction, resolveLocalStateWrite, resolveProps, revisionState, sameView, snapshotValues, trackedActionSlots, validateRecord, validateScopeConstraints, validateStateBindings,
  type ViewQueries, type ViewQueryFactory, type ActionContext, type ActionPolicy, type Binding, type ComponentContract, type NodePlan, type RuntimeCatalog,
} from "@unfol/runtime/view-model";

type Values = Record<string, unknown>;

export type ReactComponentContext = {
  props: Values;
  children: ReactNode;
  /** Data and rendered child for each record in the node's repeat, in collection order. */
  readRepeatedChildren?(): readonly { key: string; recordKey: string | number; data: Values; child: ReactNode }[];
  hasEditableBinding?(prop: string): boolean;
  writeBinding(prop: string, value: unknown): void;
  emit(event: string): void;
};

export type ReactComponentDefinition = ComponentContract & {
  render(context: ReactComponentContext): ReactNode;
};

export type ReactActionHandler<Result = void | Promise<void>> = (args: Values, context?: ActionContext) => Result;

/** Host policy for a registered React action. Plain function registrations are not cancellable and stay retryable. */
export type ReactActionDefinition<Result = void | Promise<void>> = ActionPolicy & { run: ReactActionHandler<Result> };
export type ReactActionRegistration = ReactActionHandler<unknown> | ReactActionDefinition<unknown>;

export type UnfolViewProps = {
  queries?: ViewQueryFactory;
  catalog?: RuntimeCatalog;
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

function createView(input: unknown, initialState: Values | undefined, generation: number, catalog?: RuntimeCatalog) {
  const spec = parseViewSpec(input, catalog);
  const { state: initial } = createSources(spec, { state: initialState });
  const copyValues = spec.schemaVersion === "1.2" ? snapshotValues : (values: Values) => values;
  return { input, spec, generation, defaults: initial, store: createState(initial), copyValues };
}

type ActiveActions = Pick<UnfolViewProps, "onError"> & { view: Frame; writeStatus(slot: string, value: string): void };
type ActionLifetime = {
  tracker: ActionTracker;
  current: ActiveActions | null;
  arm?: () => void;
  start?: () => void;
  finish?: () => void;
  begin?: () => void;
  end?: () => void;
};

const RetainAction = createContext<(() => () => void) | undefined>(undefined);

type Fiber = {
  tag?: number;
  return?: Fiber | null;
  child?: Fiber | null;
  sibling?: Fiber | null;
  stateNode?: { containerInfo?: unknown; current?: unknown } | null;
};

function fiberFor(node: Node): Fiber | undefined {
  for (const key of Object.keys(node)) {
    if (key.startsWith("__reactFiber$")) return (node as unknown as Record<string, Fiber>)[key];
  }
}

// The logical boundary is the nearest portal destination or root container in
// the fiber tree. A physical DOM root above a portal must not own the view.
function fiberBoundary(node: Node): { boundary: Node; portal: boolean } | undefined {
  for (let fiber = fiberFor(node); fiber; fiber = fiber.return ?? undefined) {
    if (fiber.tag !== 3 && fiber.tag !== 4) continue;
    const container = fiber.stateNode?.containerInfo;
    if (container && typeof (container as Node).nodeType === "number") {
      return { boundary: container as Node, portal: fiber.tag === 4 };
    }
  }
}

// Fallback for node shapes where React has not exposed a fiber yet.
function reactRootFor(node: Node): Node | undefined {
  for (let cursor: Node | null = node; cursor; cursor = cursor.parentNode) {
    if (Object.keys(cursor).some(key => key.startsWith("__reactContainer$"))) return cursor;
  }
}

function reactHostBoundary(node: Node): Node | undefined {
  let highest: Node | undefined;
  for (let cursor: Node | null = node; cursor; cursor = cursor.parentNode) {
    if (Object.keys(cursor).some(key => key.startsWith("__reactFiber$"))) highest = cursor;
  }
  return highest?.parentNode ?? undefined;
}

function observationBoundary(node: Node): Node | undefined {
  return reactRootFor(node) ?? reactHostBoundary(node);
}

function childWithin(node: Node, boundary: Node): Node | undefined {
  let current = node;
  while (current.parentNode && current.parentNode !== boundary) current = current.parentNode;
  return current.parentNode === boundary ? current : undefined;
}

// A portal destination can lose its top node without a React lifecycle call.
// Share one destination observer per node and index watches by their top node,
// so removing an unrelated node checks only the affected portal.
type PortalWatch = { top: Node; check(): void; onInsert?: () => void };
const portalWatches = new WeakMap<Node, {
  observer: MutationObserver;
  watches: Map<Node, Set<PortalWatch>>;
  inserters: Map<() => void, number>;
}>();

function watchPortalDestination(boundary: Node, watch: PortalWatch): () => void {
  let entry = portalWatches.get(boundary);
  if (!entry) {
    const watches = new Map<Node, Set<PortalWatch>>();
    const inserters = new Map<() => void, number>();
    const observer = new MutationObserver(records => {
      let hasInsertions = false;
      for (const record of records) {
        for (const node of record.removedNodes) {
          const affected = watches.get(node);
          if (!affected) continue;
          for (const item of [...affected]) item.check();
        }
        if (record.addedNodes.length) hasInsertions = true;
      }
      // One grouped pass per delivery, over the indexed view callbacks only,
      // however many insertion records the batch contains.
      if (hasInsertions) {
        for (const callback of [...inserters.keys()]) callback();
      }
    });
    observer.observe(boundary, { childList: true });
    entry = { observer, watches, inserters };
    portalWatches.set(boundary, entry);
  }
  let subscriptions = entry.watches.get(watch.top);
  if (!subscriptions) entry.watches.set(watch.top, subscriptions = new Set());
  subscriptions.add(watch);
  if (watch.onInsert) entry.inserters.set(watch.onInsert, (entry.inserters.get(watch.onInsert) ?? 0) + 1);
  return () => {
    const current = entry!.watches.get(watch.top);
    if (current) {
      current.delete(watch);
      if (!current.size) entry!.watches.delete(watch.top);
    }
    if (watch.onInsert) {
      const count = (entry!.inserters.get(watch.onInsert) ?? 0) - 1;
      if (count > 0) entry!.inserters.set(watch.onInsert, count);
      else entry!.inserters.delete(watch.onInsert);
    }
    if (!entry!.watches.size) {
      entry!.observer.disconnect();
      portalWatches.delete(boundary);
    }
  };
}

// A removed iframe loses its document's defaultView, so remember its
// hosting element while the frame is still connected.
const documentFrames = new WeakMap<Document, Element>();
const accessibleDocuments = new WeakSet<Document>();
const liveDocuments = new WeakSet<Document>();
const inertDocuments = new WeakSet<Document>();

function frameElementOf(doc: Document): Element | null {
  const frame = doc.defaultView?.frameElement ?? null;
  if (frame) {
    documentFrames.set(doc, frame);
    try {
      if ((frame as HTMLIFrameElement).contentDocument === doc) accessibleDocuments.add(doc);
    } catch { /* cross-origin frames stay unmarked */ }
  }
  // Documents born without a browsing context (DOMParser, template
  // fragments) are inert from the start; documents observed with one that
  // later loses it were discarded.
  if (doc.defaultView) liveDocuments.add(doc);
  else if (!liveDocuments.has(doc)) inertDocuments.add(doc);
  return frame ?? documentFrames.get(doc) ?? null;
}

// An iframe element stays connected when it navigates, but then it shows a
// different document than the one the view was mounted in. A document we
// could once access that is now unreachable (new document still loading, or
// an opaque-origin replacement) has likewise been left behind.
function documentReplaced(doc: Document): boolean {
  const frame = documentFrames.get(doc) ?? doc.defaultView?.frameElement ?? null;
  if (!frame) {
    if (inertDocuments.has(doc)) return false;
    if (liveDocuments.has(doc)) return doc.defaultView === null;
    // A non-top-level document without a browsing context was discarded
    // (e.g. its iframe navigated away before we ever cached the frame).
    return doc !== document && doc.defaultView === null;
  }
  try {
    const current = (frame as HTMLIFrameElement).contentDocument;
    return accessibleDocuments.has(doc) ? current !== doc : !!current && current !== doc;
  } catch {
    return accessibleDocuments.has(doc);
  }
}

function rootContainerFor(node: Node): Node | undefined {
  for (let fiber = fiberFor(node); fiber; fiber = fiber.return ?? undefined) {
    if (fiber.tag !== 3) continue;
    const container = fiber.stateNode?.containerInfo;
    if (container && typeof (container as Node).nodeType === "number") return container as Node;
  }
  return undefined;
}

function documentOf(node?: Node): Document | null {
  return node?.nodeType === 9 ? node as Document : node?.ownerDocument ?? null;
}

function nodeInReplacedDocument(node: Node): boolean {
  const doc = documentOf(node);
  return !!doc && documentReplaced(doc);
}

function parentThroughHosts(node: Node): Node | null {
  if (node.nodeType === 11) return (node as ShadowRoot).host;
  if (node.nodeType === 9) return frameElementOf(node as Document);
  return node.parentNode;
}

// A node inside a removed iframe still reports isConnected within that
// iframe's document, so walk through ShadowRoot hosts and hosting documents
// to the element that embeds them before judging connectivity.
function hostConnected(node: Node): boolean {
  let current: Node | null = node;
  while (current) {
    if (current.nodeType === 9) {
      if (documentReplaced(current as Document)) return false;
      const frame = frameElementOf(current as Document);
      if (!frame) return true;
      current = frame;
      continue;
    }
    if (current.nodeType === 11) {
      current = (current as ShadowRoot).host;
      continue;
    }
    if (!current.isConnected) return false;
    current = current.parentNode;
  }
  return true;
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
    commitPatch(next: Values) {
      shared = undefined;
      publish(next);
    },
    writeStatus(key: string, value: string) {
      if (!Object.is(state[key], value)) publish({ ...state, [key]: value });
    },
    edit(plan: Plan, data: Values, source: Binding["source"], value: unknown) {
      const { key, fields } = source;
      if (!fields.length && Object.is(state[key], value)) return;
      let next: Values;
      let paths: [string, readonly string[]][] = [[key, fields]];
      if (fields.length && (shared ??= sharedStateKeys(state)).has(key)) {
        // Clone across state keys when other routes can reach the same edited object.
        next = replaceField(state, [key, ...fields], value) as Values;
        paths = Array.from(shared, name => [name, []]);
      } else {
        const branch = replaceField(state[key], fields, value);
        next = { ...state, [key]: branch };
      }
      for (const [name, path] of paths) validateStateBindings(plan, name, next[name], path);
      validateScopeConstraints(plan, { state: next, data }, { kind: "state", paths });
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
    validateScopeConstraints(repeat.template, { state: store.getState(), data: item });
    stores.push(store);
    rows.set(id, { store, data: item, tree: prepareNode(repeat.template, item, scopes, stores, old?.tree) });
  }
  return { plan, children, rows };
}

type Frame = {
  inputs: UnfolViewProps;
  queries?: ViewQueries;
  view: ReturnType<typeof createView>;
  tree: PreparedNode;
  data: Values;
  inputData: Values;
  components: UnfolViewProps["components"];
  catalog: UnfolViewProps["catalog"];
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
  const { data: inputData = emptyData, components, actions, catalog } = props;
  const reuseQueries = previous && previous.view.input === props.spec &&
    previous.inputs.queries === props.queries && previous.catalog === catalog;
  const queries = reuseQueries ? previous.queries : prepareQueries(view.spec, { state: view.store.getState(), data: inputData }, props);
  const reuseData = previous?.inputData === inputData && !previous.queries && previous.view.spec.schemaVersion === view.spec.schemaVersion;
  const data = queries ? view.copyValues(queries.withData(inputData)) : reuseData ? previous.data : view.copyValues(inputData);
  const validated = planTree(view.spec.root, { state: view.store.getState(), data }, { components, actions, catalog });
  const reusable = !!previous && previous.view.input === props.spec
    && previous.catalog === catalog && sameRecord(previous.components, components) && sameRecord(previous.actions, actions);
  const plan = reusable ? previous.tree.plan : validated;
  const priorTree = previous?.view.generation === view.generation &&
    nodeIdentity(previous.tree.plan.node, 0) === nodeIdentity(plan.node, 0) ? previous.tree : undefined;
  const scopes: PreparedScope[] = [];
  const stores: Store[] = [];
  const store = prepareScope(view.store, plan, scopes);
  if (store !== view.store) view = { ...view, store };
  stores.push(store);
  validateScopeConstraints(plan, { state: store.getState(), data });
  const tree = prepareNode(plan, data, scopes, stores, priorTree);
  return { inputs: props, queries, view, tree, actions, components, catalog, inputData, data, scopes, stores };
}

type Rejection = { error: unknown };

function sameInputs(a: UnfolViewProps, b: UnfolViewProps) {
  return a.queries === b.queries && a.spec === b.spec && a.data === b.data && a.components === b.components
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
    onQueryData={active => {
      // Validate the result before accepting it. A malformed collection becomes a query error.
      const next = prepareView(active.inputs, active);
      setAttempt(current => {
        if (current.frame.queries !== active.queries) return current;
        const frame = current.frame.inputs === active.inputs ? next : prepareView(current.frame.inputs, current.frame);
        return { ...current, frame };
      });
    }}
    onRetry={prepare}
    onCommit={() => { if (!rejection) notified.current = null; }}
    onReject={(accepted, error) => setAttempt({ frame: accepted, inputs, rejection: { error } })} />;
}

type BoundaryProps = Pick<UnfolViewProps, "onError"> & {
  frame: Frame;
  onCommit(): void;
  onQueryData(frame: Frame): void;
  onReject(accepted: Frame, error: unknown): void;
  onRetry(accepted: Frame): void;
};

type BoundaryState = { failure: Rejection | null; accepted: Frame | null; markerReady: boolean };

class RevisionBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failure: null, accepted: null, markerReady: false };
  private active?: Frame;
  private stopQueries?: () => void;
  private marker?: HTMLTemplateElement;
  private boundary?: Node;
  private portalTop?: Node;
  private watched?: MutationObserver;
  private destinationUnsubscribe?: () => void;
  private contentUnsubscribes: Array<() => void> = [];
  private frameCleanups: Array<() => void> = [];
  private wantMarker = false;
  private markerWanted = false;
  private wantWatch = false;
  private pendingCancellable = new Map<ActionLifetime, number>();
  private pendingTotal = 0;
  private pendingActions = new Map<ActionLifetime, number>();
  private pendingActionTotal = 0;
  private pendingErrors = 0;
  private retainedActions = 0;
  private rootNodes: Node[] = [];
  private hadRoots = false;
  private watchedRootNodes?: Node[];
  private portalContainers: Node[] = [];
  private watchedContainers?: Node[];
  private watchedLinks?: Array<[Node, Node]>;
  private rootContainer?: Node;
  private destinationInstalled = false;
  private unmounting = false;
  private emptyExternalRender = false;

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
    const previous = this.active;
    this.active = frame;
    if (frame?.queries !== previous?.queries || frame?.view.store !== previous?.view.store || !this.stopQueries) {
      this.stopQueries?.();
      this.stopQueries = undefined;
      const session = frame?.queries;
      if (session && frame) {
        const store = frame.view.store;
        const sync = () => session.update(store.getState(), () => this.props.onQueryData(this.active ?? frame));
        const unsubscribe = store.subscribe(sync);
        this.stopQueries = () => { unsubscribe(); session.close(); };
        sync();
      }
    }
    const nextLifetimes = new Set((frame?.stores ?? []).map(store => store.lifetime));
    for (const store of previous?.stores ?? []) {
      store.lifetime.current = null;
      if (!nextLifetimes.has(store.lifetime)) {
        // Disposed views and removed keyed rows cancel host work they declared cancellable.
        const lifetime = store.lifetime;
        const pending = this.pendingCancellable.get(lifetime) ?? 0;
        this.pendingTotal -= pending;
        this.pendingCancellable.delete(lifetime);
        const actions = this.pendingActions.get(lifetime) ?? 0;
        this.pendingActionTotal -= actions;
        this.pendingActions.delete(lifetime);
        lifetime.arm = undefined;
        lifetime.start = undefined;
        lifetime.finish = undefined;
        lifetime.begin = undefined;
        lifetime.end = undefined;
        lifetime.tracker.abort();
      }
    }
    if (!frame) {
      this.watched?.disconnect();
      this.watched = undefined;
      this.stopDestinationWatch();
      this.marker = undefined;
      this.markerWanted = false;
      this.rootNodes = [];
      this.hadRoots = false;
      this.wantMarker = false;
      this.wantWatch = false;
      this.pendingCancellable.clear();
      this.pendingTotal = 0;
      this.pendingActions.clear();
      this.pendingActionTotal = 0;
    } else if (this.marker && !this.pendingActionTotal && !this.pendingErrors && !this.retainedActions) {
      this.forceUpdate();
    }
    const report = this.props.onError;
    for (const store of frame?.stores ?? []) {
      const lifetime = store.lifetime;
      function writeStatus(slot: string, value: string) {
        const state = store.getState();
        if (Object.hasOwn(state, slot) && typeof state[slot] === "string") store.writeStatus(slot, value);
      }
      // Defer host errors until a possible unmount has closed the view. Hidden
      // Activity content remains active, so its failures still reach the host.
      const onError = report ? (error: unknown, context: { action: string }) => {
        this.pendingErrors++;
        setTimeout(() => {
          try {
            // An internal ancestor removal leaves the marker in its detached
            // parent; a host move detaches the whole boundary and stays mounted.
            const removed = this.removedFromMountedParent();
            const active = this.active?.stores.some(candidate => candidate.lifetime === lifetime);
            if (!active || removed) return;
            try {
              this.props.onError?.(error, context);
            } catch (hostError) {
              console.error("Unfol: onError handler threw.", hostError);
            }
          } finally {
            this.pendingErrors--;
            if (this.active && !this.pendingErrors && !this.pendingActionTotal &&
              !this.retainedActions) this.forceUpdate();
          }
        }, 0);
      } : undefined;
      store.lifetime.current = { view: frame!, onError, writeStatus };
      lifetime.arm = () => this.ensureMarker();
      lifetime.start = () => this.startCancellable(lifetime);
      lifetime.finish = () => this.finishCancellable(lifetime);
      lifetime.begin = () => this.startAction(lifetime);
      lifetime.end = () => this.endAction(lifetime);
    }
    if (frame && !this.pendingTotal) this.stopWatching();
  }
  shouldComponentUpdate(next: BoundaryProps, state: BoundaryState) {
    return next.frame !== this.props.frame || next.onError !== this.props.onError ||
      state.failure !== this.state.failure || state.markerReady !== this.state.markerReady;
  }
  componentDidMount() {
    this.unmounting = false;
    this.confirmFrame();
    this.refreshRoots();
    if (this.wantMarker) this.ensureMarker();
    if (this.wantWatch) this.ensureWatched();
  }
  componentWillUnmount() {
    this.unmounting = true;
    this.stopQueries?.();
    this.stopQueries = undefined;
    // React calls this hook when Suspense or Activity hides a tree too. Those
    // keep the host nodes mounted; a disconnection in the same commit is a real
    // unmount. A boundary that is itself detached and still contains the marker
    // is a temporary host move.
    if (this.wantWatch) this.ensureDestinationWatch();
    const marker = this.marker;
    queueMicrotask(() => {
      if (!this.active || !marker || marker.isConnected) return;
      if (this.removedFromMountedParent()) this.activate(undefined);
    });
  }
  private attachMarker = (element: HTMLTemplateElement | null) => {
    if (!element) {
      // Keep the last marker while an action view may be unmounting so its
      // observers can still see the removal. A revision that makes the view
      // static drops the marker and its watchers immediately.
      if (this.retainedActions > 0 || this.pendingActionTotal > 0 || this.pendingErrors > 0) return;
      this.marker = undefined;
      this.markerWanted = false;
      this.rootNodes = [];
      this.hadRoots = false;
      this.stopWatching();
      return;
    }
    this.marker = element;
    // Recalculate the host boundary whenever React installs a new marker; a
    // portal may have replaced its top node while the previous marker was out.
    this.boundary = undefined;
    this.portalTop = undefined;
    this.rootContainer = rootContainerFor(element);
    this.resolveBoundary(element);
    this.refreshRoots();
    if (this.wantWatch) {
      this.watched?.disconnect();
      this.watched = undefined;
      this.stopDestinationWatch();
      this.ensureWatched();
    }
  };
  private belongsToBoundary(node: Node): boolean {
    for (let fiber = fiberFor(node); fiber; fiber = fiber.return ?? undefined) {
      if (fiber.stateNode === this) return true;
    }
    return false;
  }
  private domRoots(): Node[] {
    const marker = this.marker;
    const parent = marker?.parentNode;
    if (!marker || !parent) return [];
    return [...parent.childNodes].filter(node =>
      (node.nodeType === 1 || node.nodeType === 3) &&
      !(node instanceof Element && (node.tagName === "TEMPLATE" || node.hasAttribute("data-unfol-marker"))) &&
      this.belongsToBoundary(node));
  }
  private intendedRoots(): Node[] {
    const marker = this.marker;
    if (!marker) return [];
    let boundaryFiber: Fiber | undefined;
    for (let fiber = fiberFor(marker); fiber; fiber = fiber.return ?? undefined) {
      if (fiber.stateNode === this) { boundaryFiber = fiber; break; }
    }
    if (!boundaryFiber) return this.domRoots();
    // The DOM property may point at the alternate fiber tree that React just
    // stopped using. Resolve the committed tree through its root instead.
    const committed = [boundaryFiber, (boundaryFiber as Fiber & { alternate?: Fiber | null }).alternate]
      .find(candidate => {
        if (!candidate) return false;
        let root: Fiber = candidate;
        while (root.return) root = root.return;
        return root.tag === 3 && root.stateNode?.current === root;
      }) ?? boundaryFiber;
    const roots: Node[] = [];
    const containers: Node[] = [];
    // Descend normally until the first host node on each branch, then only
    // look for portals below it: sibling roots still count, descendants of a
    // host root share its connectivity, and portal content lives elsewhere.
    const stack: Array<{ fiber: Fiber; portalOnly: boolean }> = [];
    if (committed.child) stack.push({ fiber: committed.child, portalOnly: false });
    while (stack.length) {
      const { fiber, portalOnly } = stack.pop()!;
      if (fiber.tag === 4) {
        const container = fiber.stateNode?.containerInfo as Node | undefined;
        if (container && typeof container.nodeType === "number" && !containers.includes(container)) {
          containers.push(container);
        }
        if (fiber.child) stack.push({ fiber: fiber.child, portalOnly: false });
        if (fiber.sibling) stack.push({ fiber: fiber.sibling, portalOnly });
        continue;
      }
      if (fiber.tag === 5 || fiber.tag === 6) {
        if (!portalOnly) {
          const node = fiber.stateNode as Node | null;
          if (node && typeof node.nodeType === "number" && node !== marker &&
            !(node instanceof Element && node.hasAttribute("data-unfol-marker"))) {
            roots.push(node);
          }
        }
        if (fiber.child) stack.push({ fiber: fiber.child, portalOnly: true });
        if (fiber.sibling) stack.push({ fiber: fiber.sibling, portalOnly });
        continue;
      }
      if (fiber.child) stack.push({ fiber: fiber.child, portalOnly });
      if (fiber.sibling) stack.push({ fiber: fiber.sibling, portalOnly });
    }
    this.portalContainers = containers;
    return roots;
  }
  private refreshRoots(): boolean {
    const previous = this.rootNodes;
    const next = this.marker?.isConnected ? this.intendedRoots() : previous;
    this.rootNodes = next;
    if (this.marker?.isConnected) this.hadRoots = next.length > 0;
    this.rememberRootDocuments();
    return previous.length !== next.length || previous.some((node, index) => node !== next[index]);
  }
  // Remember hosting frames while their documents are still reachable, so
  // deferred error checks can tell a document that later disappears even
  // when no cancellable watch was ever installed for this view. Roots can
  // move to another document after mount, so this also runs at action start.
  private rememberRootDocuments() {
    const docs = new Set<Document>();
    if (this.marker?.ownerDocument) docs.add(this.marker.ownerDocument);
    const rootDoc = documentOf(this.rootContainer);
    if (rootDoc) docs.add(rootDoc);
    for (const node of this.rootNodes) if (node.ownerDocument) docs.add(node.ownerDocument);
    for (const node of this.portalContainers) if (node.ownerDocument) docs.add(node.ownerDocument);
    for (const doc of docs) frameElementOf(doc);
  }
  private hasVisibleRootOutside(doc: Document): boolean {
    // A root may have been replaced (section -> article) without refreshing
    // the cache while another root stayed connected; decide on current roots
    // and re-watch them under their new identities.
    const current = this.intendedRoots();
    const changed = current.length !== this.rootNodes.length ||
      current.some((node, index) => node !== this.rootNodes[index]);
    this.rootNodes = current;
    this.hadRoots = current.length > 0;
    if (changed) {
      this.rememberRootDocuments();
      if (this.watched) this.ensureDestinationWatch();
    }
    return current.some(node => node.ownerDocument !== doc && hostConnected(node));
  }
  private inDocument(doc: Document): boolean {
    return documentOf(this.marker) === doc || documentOf(this.boundary) === doc || documentOf(this.rootContainer) === doc;
  }
  private resolveBoundary(node: Node) {
    if (this.boundary) return;
    const logical = fiberBoundary(node);
    if (!logical) {
      this.boundary = observationBoundary(node);
      return;
    }
    this.boundary = logical.boundary;
    // A portal is observed at its own top host node, not at a broad destination
    // such as document.body that receives unrelated host mutations.
    if (logical.portal) this.portalTop = childWithin(node, logical.boundary);
  }
  private retainAction = () => {
    this.retainedActions++;
    this.ensureMarker();
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.retainedActions--;
      if (!this.retainedActions && !this.pendingActionTotal && !this.pendingErrors && this.active) {
        this.forceUpdate();
      }
    };
  };
  private ensureMarker() {
    this.wantMarker = true;
    if (this.marker || this.markerWanted) return;
    this.markerWanted = true;
    if (!this.state.markerReady) this.setState({ markerReady: true });
    else this.forceUpdate();
  }
  private refreshRootsFromInsertion = () => {
    // Only a view that confirmed an empty external render can have a root
    // restored by an insertion; other insertions must not re-walk its roots.
    if (!this.active || !this.watched || !this.emptyExternalRender) return;
    const current = this.intendedRoots();
    if (current.length === 0) return;
    if (current.length === this.rootNodes.length &&
      current.every((node, index) => node === this.rootNodes[index])) return;
    this.rootNodes = current;
    this.hadRoots = true;
    this.emptyExternalRender = false;
    this.stopDestinationWatch();
    this.ensureDestinationWatch();
  };
  private removedFromMountedParent() {
    const marker = this.marker;
    if (!marker) return false;
    if (nodeInReplacedDocument(marker)) return true;
    if (this.rootContainer && nodeInReplacedDocument(this.rootContainer)) return true;
    if (marker.isConnected) {
      if (!this.retainedActions && !this.pendingActionTotal) return false;
      // Fast path: the roots React last rendered are still present.
      if (this.rootNodes.some(node => hostConnected(node))) return false;
      // React may have swapped the root without re-rendering this boundary
      // (for example a component with local state). Recompute the intended
      // roots from the current fiber tree: a legitimate text/null render has
      // no host roots, while a host removal leaves the expected roots behind
      // in the fiber tree but disconnected in the document.
      const current = this.intendedRoots();
      if (current.length === 0) {
        this.rootNodes = current;
        this.hadRoots = false;
        this.emptyExternalRender = true;
        return false;
      }
      if (current.some(node => hostConnected(node))) {
        this.rootNodes = current;
        this.hadRoots = true;
        this.emptyExternalRender = false;
        if (this.watched) {
          this.stopDestinationWatch();
          this.ensureDestinationWatch();
        }
        return false;
      }
      return true;
    }
    // The marker's own container can be removed while portal roots of this
    // view stay mounted outside it. Roots inside the marker's detached
    // subtree are disconnected by that removal alone; external roots decide
    // whether React still renders the view.
    let detachedTop: Node = marker;
    while (detachedTop.parentNode) detachedTop = detachedTop.parentNode;
    const external = (node: Node) => node !== detachedTop && !detachedTop.contains(node);
    if (this.rootNodes.length > 0 && this.rootNodes.every(node => hostConnected(node))) return false;
    const current = this.intendedRoots();
    const externalRoots = current.filter(node => external(node));
    if (externalRoots.some(node => hostConnected(node))) {
      this.rootNodes = current;
      this.hadRoots = true;
      this.emptyExternalRender = false;
      // A replaced external root must be watched under its new identity.
      if (this.watched) this.ensureDestinationWatch();
      return false;
    }
    if (!this.unmounting && this.emptyExternalRender && externalRoots.length === 0) {
      // The same confirmed empty render is still in effect; later checks
      // (foreign insertions, deferred errors) must recognize it again.
      this.rootNodes = current;
      this.hadRoots = current.length > 0;
      return false;
    }
    if (!this.unmounting && externalRoots.length === 0 &&
      this.rootNodes.some(node => external(node) && !current.includes(node))) {
      // React confirmed a render without external host content (e.g. null):
      // the previous external roots left the fiber tree instead of being
      // removed by the host. Keep destination watches so a restored root is
      // picked up by insertion again.
      this.rootNodes = current;
      this.hadRoots = current.length > 0;
      this.emptyExternalRender = true;
      return false;
    }
    // A marker keeps its DOM parent inside a removed subtree. A connected
    // boundary means an ancestor inside it was removed; a detached boundary
    // that no longer contains the marker means the view itself was unmounted.
    if (!this.boundary) this.resolveBoundary(marker);
    const boundary = this.boundary;
    return !!boundary && (nodeInReplacedDocument(boundary) || hostConnected(boundary) || !boundary.contains(marker));
  }
  private ensureWatched() {
    this.wantWatch = true;
    this.ensureMarker();
    const marker = this.marker;
    if (!marker) return;
    if (this.watched) {
      this.ensureDestinationWatch();
      return;
    }
    this.resolveBoundary(marker);
    const observer = new MutationObserver(() => {
      if (!this.active) {
        observer.disconnect();
        return;
      }
      // Removing a parent inside the observed host subtree disconnects the
      // marker while the boundary stays connected. Mutations inside a moved
      // boundary leave it detached and must not cancel work.
      if (this.removedFromMountedParent()) this.activate(undefined);
    });
    this.watched = observer;
    const target = this.portalTop ?? this.boundary ?? marker.getRootNode();
    observer.observe(target, { childList: true, subtree: true });
    this.ensureDestinationWatch();
  }
  private ensureDestinationWatch(knownLinks?: Array<[Node, Node]>) {
    if (!this.boundary) return;
    if (this.watchedRootNodes === undefined) this.refreshRoots();
    const roots = this.rootNodes;
    const sameRoots = this.watchedRootNodes !== undefined &&
      this.watchedRootNodes.length === roots.length &&
      this.watchedRootNodes.every((node, index) => node === roots[index]);
    const sameContainers = this.watchedContainers !== undefined &&
      this.watchedContainers.length === this.portalContainers.length &&
      this.watchedContainers.every((node, index) => node === this.portalContainers[index]);
    const links = knownLinks ?? this.portalChain();
    const sameLinks = this.watchedLinks !== undefined &&
      this.watchedLinks.length === links.length &&
      this.watchedLinks.every(([child, parent], index) => child === links[index]![0] && parent === links[index]![1]);
    if (this.destinationInstalled && sameRoots && sameContainers && sameLinks) return;
    this.stopDestinationWatch();
    const check = () => {
      if (!this.active) return;
      // A moved destination or ancestor keeps its roots connected but changes
      // the physical links: re-subscribe under the new parents first.
      this.refreshPortalChain();
      if (this.removedFromMountedParent()) this.activate(undefined);
    };
    const watches = new Map<Node, Map<Node, PortalWatch>>();
    const subscribe = (parent: Node, top: Node) => {
      let byTop = watches.get(parent);
      if (!byTop) watches.set(parent, byTop = new Map());
      let watch = byTop.get(top);
      if (!watch) byTop.set(top, watch = { top, check });
      return watch;
    };
    if (this.portalTop) {
      const watch = subscribe(this.boundary, this.portalTop);
      watch.onInsert = this.refreshRootsFromInsertion;
      this.destinationUnsubscribe = watchPortalDestination(this.boundary, watch);
    }
    // Read each root's parent once and group roots by it, instead of crossing
    // every root with every portal container.
    const parentByRoot = new Map<Node, Node | null>();
    const rootsByParent = new Map<Node, Node[]>();
    for (const root of roots) {
      const parent = root.parentNode;
      parentByRoot.set(root, parent);
      if (!parent) continue;
      let siblings = rootsByParent.get(parent);
      if (!siblings) rootsByParent.set(parent, siblings = []);
      siblings.push(root);
    }
    for (const root of roots) {
      if (root !== this.portalTop && parentByRoot.get(root) === this.boundary) {
        // A direct portal has no wrapper around the view, so its visible root is
        // a sibling of the observed marker and needs its own destination watch.
        // When the boundary doubles as the destination, restored roots are
        // likewise only visible as boundary insertions.
        const watch = subscribe(this.boundary, root);
        watch.onInsert = this.refreshRootsFromInsertion;
        this.contentUnsubscribes.push(watchPortalDestination(this.boundary, watch));
      }
    }
    const containers = new Set(this.portalContainers);
    for (const [container, containerRoots] of rootsByParent) {
      if (!containers.has(container) || container === this.boundary) continue;
      for (const root of containerRoots) {
        const watch = subscribe(container, root);
        // A root restored after a temporary null render is only visible as
        // an insertion into its destination (global ones included); the
        // refresh itself is gated to views awaiting a restore.
        watch.onInsert = this.refreshRootsFromInsertion;
        this.contentUnsubscribes.push(watchPortalDestination(container, watch));
      }
    }
    for (const [child, parent] of links) {
      // The document-to-iframe link cannot be observed from the iframe
      // element; removing the element itself is watched at its own parent.
      if (child.nodeType === 9) continue;
      this.contentUnsubscribes.push(watchPortalDestination(parent, subscribe(parent, child)));
    }
    // Navigating a hosting iframe swaps its document without any DOM
    // mutation in this document, so listen for its load instead. The old
    // document also announces its exit with pagehide, which fires before
    // the new document is committed (and before load if a subresource is
    // still pending).
    const frames = new Set<Node>();
    const hostingDocs = new Set<Document>();
    for (const [child, parent] of links) {
      if (child.nodeType === 9) {
        frames.add(parent);
        hostingDocs.add(child as Document);
      }
    }
    // The container that received createRoot may live in a top-level
    // auxiliary window with no iframe link; register its exit anyway.
    const rootDoc = documentOf(this.rootContainer);
    if (rootDoc) hostingDocs.add(rootDoc);
    for (const frame of frames) {
      const onLoad = () => {
        if (!this.active) return;
        this.refreshPortalChain();
        if (this.removedFromMountedParent()) this.activate(undefined);
      };
      frame.addEventListener("load", onLoad);
      this.frameCleanups.push(() => frame.removeEventListener("load", onLoad));
    }
    for (const doc of hostingDocs) {
      const win = doc.defaultView;
      if (!win) continue;
      const onPageHide = (event: PageTransitionEvent) => {
        // A cached page resumes with the same React tree and pending actions.
        if (event.persisted || !this.active) return;
        // The exit of the logical root's own document always cancels, even
        // when a portal root stays visible outside it. A secondary iframe
        // document only cancels when no root outside it remains; otherwise
        // the load check after the new document commits decides.
        if (this.inDocument(doc) || !this.hasVisibleRootOutside(doc)) this.activate(undefined);
      };
      win.addEventListener("pagehide", onPageHide);
      this.frameCleanups.push(() => win.removeEventListener("pagehide", onPageHide));
    }
    this.watchedRootNodes = [...roots];
    this.watchedContainers = [...this.portalContainers];
    this.watchedLinks = links;
    this.destinationInstalled = true;
  }
  private portalChain(): Array<[Node, Node]> {
    const links: Array<[Node, Node]> = [];
    const seen = new Set<Node>();
    // Every node has one physical parent, including shadow and frame hosts.
    // Once paths meet, the remaining links are already indexed for this view.
    for (const start of [this.rootContainer, this.boundary, ...this.portalContainers]) {
      let child = start;
      while (child && !seen.has(child)) {
        seen.add(child);
        const parent = parentThroughHosts(child);
        if (!parent) break;
        links.push([child, parent]);
        child = parent;
      }
    }
    return links;
  }
  private refreshPortalChain() {
    if (!this.watchedLinks) return;
    const links = this.portalChain();
    const changed = links.length !== this.watchedLinks.length ||
      links.some(([child, parent], index) => child !== this.watchedLinks![index]![0] || parent !== this.watchedLinks![index]![1]);
    if (!changed) return;
    this.stopDestinationWatch();
    this.ensureDestinationWatch(links);
  }
  private stopDestinationWatch() {
    for (const cleanup of this.frameCleanups) cleanup();
    this.frameCleanups = [];
    this.destinationUnsubscribe?.();
    this.destinationUnsubscribe = undefined;
    for (const unsubscribe of this.contentUnsubscribes) unsubscribe();
    this.contentUnsubscribes = [];
    this.watchedRootNodes = undefined;
    this.watchedContainers = undefined;
    this.watchedLinks = undefined;
    this.destinationInstalled = false;
  }
  private startCancellable(lifetime: ActionLifetime) {
    this.ensureWatched();
    this.pendingCancellable.set(lifetime, (this.pendingCancellable.get(lifetime) ?? 0) + 1);
    this.pendingTotal++;
  }
  private finishCancellable(lifetime: ActionLifetime) {
    const pending = this.pendingCancellable.get(lifetime);
    if (pending === undefined) return;
    if (pending <= 1) this.pendingCancellable.delete(lifetime);
    else this.pendingCancellable.set(lifetime, pending - 1);
    this.pendingTotal--;
    if (!this.pendingTotal) this.stopWatching();
  }
  private startAction(lifetime: ActionLifetime) {
    this.rememberRootDocuments();
    this.pendingActions.set(lifetime, (this.pendingActions.get(lifetime) ?? 0) + 1);
    this.pendingActionTotal++;
  }
  private endAction(lifetime: ActionLifetime) {
    const pending = this.pendingActions.get(lifetime);
    if (pending === undefined) return;
    if (pending <= 1) this.pendingActions.delete(lifetime);
    else this.pendingActions.set(lifetime, pending - 1);
    this.pendingActionTotal--;
    // A now-static view drops the marker once every in-flight action settles.
    if (!this.pendingActionTotal && !this.pendingErrors && !this.retainedActions) this.forceUpdate();
  }
  private stopWatching() {
    this.watched?.disconnect();
    this.watched = undefined;
    this.stopDestinationWatch();
    this.wantWatch = false;
  }
  getSnapshotBeforeUpdate(previous: BoundaryProps) {
    return previous.frame.view.input !== this.props.frame.view.input ? captureFocus(document) : null;
  }
  componentDidUpdate(previous: BoundaryProps, _state: BoundaryState, restore: (() => void) | null) {
    this.unmounting = false;
    if (this.watched && this.refreshRoots()) {
      this.stopDestinationWatch();
      this.ensureDestinationWatch();
    }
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
      <RetainAction.Provider value={this.retainAction}>
        <RenderScope key={frame.view.generation} store={frame.view.store} tree={frame.tree}
          data={frame.data} actions={frame.actions} copyValues={frame.view.copyValues} />
      </RetainAction.Provider>
      {this.state.markerReady && (this.retainedActions > 0 || this.pendingActionTotal > 0 || this.pendingErrors > 0) &&
        <template data-unfol-marker="" ref={this.attachMarker} />}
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
  const retainAction = useContext(RetainAction);
  const actionable = !!plan.node.on && Object.keys(plan.node.on).length > 0;
  useLayoutEffect(() => {
    if (!actionable || !retainAction) return;
    return retainAction();
  }, [actionable, retainAction]);

  const children = Array.from(tree.children, ([key, child]) =>
    <RenderNode key={key} tree={child} state={state} scopePlan={scopePlan} store={store} data={data} actions={actions} copyValues={copyValues} />);
  const { rows } = tree;
  const { repeat } = plan;
  if (rows && repeat) {
    for (const [id, row] of rows) {
      children.push(<RenderScope key={JSON.stringify([repeat.identity, id])} {...row} actions={actions} copyValues={copyValues} />);
    }
  }

  return plan.component.render({
    props: copyValues(resolveProps(plan, { state, data })),
    children,
    ...(rows && repeat && { readRepeatedChildren: () => Array.from(rows, ([key, row], index) => ({
      key, recordKey: row.data[repeat.key] as string | number,
      data: copyValues(row.data), child: children[tree.children.size + index],
    })) }),
    hasEditableBinding(prop) {
      const binding = plan.bindings.get(prop);
      return binding?.source.kind === "state" && binding.contract.editable === true;
    },
    writeBinding(prop, value) {
      const current = committed.current;
      if (!current) return;
      const input = value !== null && typeof value === "object" ? current.copyValues({ value }).value : value;
      const source = editableBinding(current.plan, prop, input);
      current.store.edit(current.scopePlan, current.data, source, input);
    },
    emit(event) {
      const current = committed.current;
      if (!current) return;
      const { store } = current;
      const patch = current.plan.node.on?.[event]?.patch;
      if (patch) {
        const frame = store.lifetime.current?.view;
        if (!frame) return;
        try {
          const sources = { state: store.getState(), data: current.data };
          const target = patch.scope === "view" ? frame.view.store : store;
          const viewScope = target === frame.view.store;
          const next = prepareStatePatch(patch, sources, { state: target.getState(), data: viewScope ? frame.data : current.data },
            viewScope ? frame.tree.plan : current.scopePlan, store !== frame.view.store);
          target.commitPatch(next.state);
        } catch (error) { reportError(store, error, "state.patch"); }
        return;
      }
      if (current.plan.node.on?.[event]?.setState) {
        try {
          const write = resolveLocalStateWrite(current.plan.node, event, store.getState(), current.plan.path);
          if (write) store.edit(current.scopePlan, current.data, write.target, write.value);
        } catch (error) {
          reportError(store, error, "state.set");
        }
        return;
      }
      const invocation = resolveAction(current.plan, event, { state: store.getState(), data: current.data }, current.actions);
      if (!invocation) return;
      const { name, action } = invocation;
      let cancellable = false;
      try {
        const args = current.copyValues(invocation.args);
        const slot = invocation.status;
        const definition = typeof action === "function"
          ? { run: action, policy: { cancellable: false, retryable: true } }
          : { run: action.run.bind(action), policy: { cancellable: action.cancellable === true, retryable: action.retryable !== false } };
        cancellable = slot !== undefined && definition.policy.cancellable;
        store.lifetime.begin?.();
        if (cancellable) store.lifetime.start?.();
        else store.lifetime.arm?.();
        const invoke = (...context: [] | [ActionContext]) => checkActionResult(definition.run(args, ...context), invocation.resultShape, invocation.path);
        const result = slot ? store.lifetime.tracker.run(slot, name, args, invoke,
          (status, slot) => store.lifetime.current?.writeStatus(slot, status), invocation.identity, definition.policy) : invoke();
        if (result) {
          const settled = Promise.resolve(result).catch(error => reportError(store, error, name));
          void settled.finally(() => {
            if (cancellable) store.lifetime.finish?.();
            store.lifetime.end?.();
          });
        } else {
          if (cancellable) store.lifetime.finish?.();
          store.lifetime.end?.();
        }
      } catch (error) {
        if (cancellable) store.lifetime.finish?.();
        store.lifetime.end?.();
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
