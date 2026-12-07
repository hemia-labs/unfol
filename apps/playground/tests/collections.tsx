import { Activity, Component, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { UnfolView, defineReactComponent, type ReactActionHandler, type ReactComponentContext } from "@unfol/react";
import { createUnfol, defineComponent, type ActionContext, type ActionHandler, type UISpec } from "@unfol/runtime";

// Browser conformance fixture. Both renderers receive this exact serialized spec.
const spec: UISpec = JSON.parse(JSON.stringify({
  schemaVersion: "1.2",
  id: "editor",
  catalogVersion: "forms/1",
  root: {
    type: "Group",
    children: [
      { type: "Filter", id: "filter" },
      {
        type: "Group", id: "editors",
        repeat: {
          from: "data.queue.records", key: "code", state: { form: { draft: "" }, saving: "idle" },
          template: { type: "Group", children: [
            { type: "Field", bind: { label: "item.customer.name", value: "state.form.draft" } },
            { type: "Reason", conditions: { hidden: { from: "state.form.draft", equals: "Rejected", negate: true } } },
            { type: "Commit", conditions: { disabled: { from: "state.form.draft", equals: "" } }, on: {
              press: { action: "commit", status: "saving", args: { id: { from: "item.code" }, text: { from: "state.form.draft" } } },
            } },
            { type: "Status", bind: { text: "state.saving" } },
          ] },
        },
      },
    ],
  },
} satisfies UISpec));
const readOnlySpec: UISpec = {
  schemaVersion: "1.2",
  id: "read-only",
  catalogVersion: "forms/1",
  root: { type: "Row" },
};
const switchingSpec: UISpec = {
  schemaVersion: "1.2",
  id: "read-only",
  catalogVersion: "forms/1",
  state: { saving: "idle" },
  root: { type: "Row", on: { press: { action: "commit", status: "saving" } } },
};
const collapsedSpec: UISpec = {
  schemaVersion: "1.2",
  id: "collapsed",
  catalogVersion: "forms/1",
  state: { saving: "idle" },
  root: {
    type: "Collapsible", props: { open: false },
    children: [{ type: "Commit", on: { press: { action: "commit", status: "saving" } } }],
  },
};
const tagSwapSpec: UISpec = {
  schemaVersion: "1.2",
  id: "tag-swap",
  catalogVersion: "forms/1",
  state: { saving: "idle", draft: "" },
  root: {
    type: "TagSwap", bind: { state: "state.saving" },
    children: [
      { type: "Field", props: { label: "First" }, bind: { value: "state.draft" } },
      { type: "Commit", on: { press: { action: "commit", status: "saving", args: { text: { from: "state.draft" } } } } },
      { type: "Status", bind: { text: "state.saving" } },
    ],
  },
};
const footerSpec: UISpec = {
  schemaVersion: "1.2",
  id: "footer",
  catalogVersion: "forms/1",
  state: { saving: "idle", draft: "" },
  root: {
    type: "SplitView",
    children: [
      { type: "Field", props: { label: "First" }, bind: { value: "state.draft" } },
      { type: "Commit", on: { press: { action: "commit", status: "saving", args: { text: { from: "state.draft" } } } } },
      { type: "Status", bind: { text: "state.saving" } },
    ],
  },
};
const textSwapSpec: UISpec = {
  schemaVersion: "1.2",
  id: "text-swap",
  catalogVersion: "forms/1",
  state: { saving: "idle", draft: "" },
  root: {
    type: "TextSwap", bind: { state: "state.saving" },
    children: [
      { type: "Field", props: { label: "First" }, bind: { value: "state.draft" } },
      { type: "Commit", on: { press: { action: "commit", status: "saving", args: { text: { from: "state.draft" } } } } },
      { type: "Status", bind: { text: "state.saving" } },
    ],
  },
};
const portalOuterSpec: UISpec = {
  schemaVersion: "1.2",
  id: "portal-outer",
  catalogVersion: "forms/1",
  state: { saving: "idle", draft: "" },
  root: {
    type: "PortalOuter",
    children: [
      { type: "Field", props: { label: "First" }, bind: { value: "state.draft" } },
      { type: "Commit", on: { press: { action: "commit", status: "saving", args: { text: { from: "state.draft" } } } } },
      { type: "Status", bind: { text: "state.saving" } },
    ],
  },
};
const nullSwapSpec: UISpec = {
  schemaVersion: "1.2",
  id: "null-swap",
  catalogVersion: "forms/1",
  state: { saving: "idle", draft: "" },
  root: {
    type: "NullSwap", bind: { state: "state.saving" },
    children: [
      { type: "Field", props: { label: "First" }, bind: { value: "state.draft" } },
      { type: "Commit", on: { press: { action: "commit", status: "saving", args: { text: { from: "state.draft" } } } } },
      { type: "Status", bind: { text: "state.saving" } },
    ],
  },
};
const props = { label: { type: "string" }, value: { type: "string", editable: true }, kind: { type: "string" } } as const;
const formProps = { label: { type: "string" }, form: { type: "object", editable: true } } as const;
const mode = new URLSearchParams(location.search);
if (mode.has("object")) {
  const repeat = spec.root.children![1]!.repeat!;
  repeat.state!.form = { draft: "", note: null, selection: "initial" };
  repeat.template.children![0] = { type: "ObjectField", bind: { label: "item.customer.name", form: "state.form" } };
  if (mode.has("mutable")) repeat.template.children![2]!.on!.press!.args!.text = { from: "state.form.note" };
  if (mode.has("map")) repeat.template.children![2]!.on!.press!.args!.text = { from: "state.form.selection" };
}
if (mode.has("sharedStatus")) {
  const repeat = spec.root.children![1]!.repeat!;
  const retry = mode.get("sharedStatus") === "retry";
  const alternate = structuredClone(repeat.template.children![2]!);
  alternate.id = "alternate";
  alternate.props = { label: retry ? "Retry" : "Reject" };
  if (!retry) {
    repeat.state!.rejection = "reject";
    alternate.on!.press!.args!.text = { from: "state.rejection" };
  }
  repeat.template.children!.push(alternate);
}

function draftValue(draft: string | null, note: string) {
  if (mode.has("invalidArgs") && note === "invalid") return { draft, note, selection: new Uint8Array([1]) };
  return mode.has("map") ? { draft, note, selection: new Map([["choice", note]]) } : { draft, note };
}
const buttonProps = { disabled: { type: "boolean" }, label: { type: "string" } } as const;
const statusProps = {
  text: { type: "string" }, slot: { type: "string" }, rejectPending: { type: "boolean" }, rejectIdle: { type: "boolean" },
} as const;
function statusText(props: Record<string, unknown>) {
  if (props.rejectPending && props.text === "pending") throw new Error("Pending status render failed");
  if (props.rejectIdle && props.text === "idle") throw new Error("Idle status render failed");
  return String(props.text);
}
const portalDest = document.createElement("div");
portalDest.id = "inner-portal";
const secondPortalDest = document.createElement("div");
secondPortalDest.id = "second-portal";
const sharedPortalParent = document.createElement("aside");
sharedPortalParent.id = "shared-portal-parent";
const sharedPortalDests = Array.from({ length: 40 }, () => {
  const dest = document.createElement("div");
  sharedPortalParent.append(dest);
  return dest;
});
const catalog = { version: "forms/2", compatibleVersions: ["forms/1"] };
// The host can declare that an uncertain write must not reuse its key.
const commitHandler: ActionHandler = (args, _view, context) => commit(args, context);
const reactCommitHandler: ReactActionHandler = (args, context) => commit(args, context);
const domReceiver = {
  owner: "dom",
  run(this: { owner?: string }, args: Record<string, unknown>, _view: unknown, context?: ActionContext) {
    if (this.owner !== "dom") throw new Error("Missing host action receiver.");
    return commit(args, context);
  },
};
const reactReceiver = {
  owner: "react",
  run(this: { owner?: string }, args: Record<string, unknown>, context?: ActionContext) {
    if (this.owner !== "react") throw new Error("Missing host action receiver.");
    return commit(args, context);
  },
};
const commitAction = mode.has("methodReceiver") ? domReceiver
  : mode.has("nonRetryable") ? { run: commitHandler, retryable: false } : commitHandler;
const reactCommitAction = mode.has("methodReceiver") ? reactReceiver
  : mode.has("suspense") && !mode.has("uncancellable") ? { run: reactCommitHandler, cancellable: true }
  : mode.has("nonRetryable") ? { run: reactCommitHandler, retryable: false } : reactCommitHandler;
const dom = createUnfol({ catalog, components: {
  ObjectField: defineComponent({ props: formProps, mount({ props, writeBinding }) {
    const element = document.createElement("label");
    const input = document.createElement("input");
    element.append(String(props.label), input);
    input.value = (props.form as { note: string | null }).note ?? "";
    input.oninput = () => writeBinding("form", draftValue(input.value, input.value));
    if (!mode.has("composite")) return { element };
    const group = document.createElement("div");
    input.setAttribute("aria-label", String(props.label));
    group.append(input);
    if (input.value) {
      const reason = document.createElement("input");
      reason.setAttribute("aria-label", "Reason");
      group.prepend(reason);
    }
    return { element: group };
  } }),
  Filter: defineComponent({ mount() {
    const element = document.createElement("h2");
    element.textContent = "Filter";
    return { element };
  } }),
  Group: defineComponent({ acceptsChildren: true, mount: () => ({ element: document.createElement("div") }) }),
  Reason: defineComponent({ props: { hidden: { type: "boolean" } }, mount({ props }) {
    const element = document.createElement("p");
    element.textContent = "Rejection reason required";
    const update = (next: Record<string, unknown>) => { element.hidden = next.hidden === true; };
    update(props);
    return { element, update };
  } }),
  Status: defineComponent({ props: statusProps, mount({ props }) {
    const element = document.createElement("p");
    element.setAttribute("role", "status");
    element.setAttribute("aria-label", "Save status");
    const update = (next: Record<string, unknown>) => {
      element.textContent = statusText(next);
      element.dataset.slot = String(next.slot ?? "saving");
    };
    update(props);
    return { element, update };
  } }),
  Field: defineComponent({ props, mount({ props, writeBinding }) {
    const element = document.createElement("input");
    element.oninput = () => writeBinding("value", element.value);
    function update(next: Record<string, unknown>) {
      element.type = String(next.kind ?? "text");
      element.setAttribute("aria-label", String(next.label));
      element.value = String(next.value);
    }
    update(props);
    return { element, update };
  } }),
  Commit: defineComponent({ props: buttonProps, events: ["press"], mount({ props, emit }) {
    const element = document.createElement("button");
    element.onclick = () => emit("press");
    const update = (next: Record<string, unknown>) => {
      element.textContent = String(next.label ?? "Save");
      element.disabled = next.disabled === true;
    };
    update(props);
    return { element, update };
  } }),
}, actions: { commit: commitAction } }, { onError: error => invalid(error) });

function BrokenPreview(): never { throw new Error("Preview render failed"); }

type Draft = { draft: string | null; note: string | null };

function ObjectEditor({ label, form, write }: { label: string; form: Draft; write(value: Draft): void }) {
  const buffer = useRef<Draft>({ draft: "", note: null });
  const mountedWrite = useRef(write);
  function edit(draft: string | null, note: string) {
    Object.assign(buffer.current, draftValue(draft, note));
    try { (mode.has("stableCallbacks") ? mountedWrite.current : write)(buffer.current); } catch (error) { invalid(error); }
  }
  return <><label>{label}<input value={form.note ?? ""} onChange={event => edit(event.target.value, event.target.value)} /></label>
    {mode.has("mutable") && <button onClick={() => edit(null, "rejected")}>Reject edit</button>}</>;
}

function BrokenWidget() {
  useLayoutEffect(() => { throw new Error("Widget setup failed"); }, []);
  return null;
}

function CommitButton({ props, emit }: Pick<ReactComponentContext, "props" | "emit">) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = button.current!;
    const press = () => emit("press");
    element.addEventListener("click", press);
    return () => element.removeEventListener("click", press);
  }, []);
  return <button ref={button} disabled={props.disabled === true}>{String(props.label ?? "Save")}</button>;
}

const portalSwapSetters = new Set<(mode: string) => void>();
function SwapRoot({ children }: { children: ReactNode }) {
  const [swapMode, setSwapMode] = useState("section");
  useEffect(() => {
    portalSwapSetters.add(setSwapMode);
    return () => { portalSwapSetters.delete(setSwapMode); };
  }, [setSwapMode]);
  if (swapMode === "null") return null;
  const Tag = swapMode === "article" ? "article" : "section";
  return <Tag data-testid="portal-swap-root">{children}</Tag>;
}

function Suspender({ promise }: { promise: Promise<void> }): never {
  throw promise;
}

function SuspenseHost({ spec, data, unmount }: { spec: UISpec; data: Record<string, unknown>; unmount(): void }) {
  const [suspended, setSuspended] = useState(false);
  const suspension = useRef<{ promise: Promise<void>; resolve(): void } | undefined>(undefined);
  if (!suspension.current) {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    suspension.current = { promise, resolve };
  }
  suspenseControl = {
    hide: () => setSuspended(true),
    show: () => { suspension.current!.resolve(); setSuspended(false); },
    unmount,
  };
  const view = <UnfolView catalog={catalog} onError={reactOnError} onInvalidSpec={invalid} spec={spec} components={components} actions={{ commit: reactCommitAction }} data={data} />;
  const framed = mode.has("nested") ? <section>{view}</section> : view;
  if (mode.has("activity")) return <Activity mode={suspended ? "hidden" : "visible"}>{framed}</Activity>;
  return <Suspense fallback={<p role="status">Loading view…</p>}>
    {suspended && <Suspender promise={suspension.current.promise} />}
    {framed}
  </Suspense>;
}

type SuspenseControl = { hide(): void; show(): void; unmount(): void };
let suspenseControl: SuspenseControl | undefined;

const components = {
  BrokenPreview: defineReactComponent({ render: () => <BrokenPreview /> }),
  BrokenWidget: defineReactComponent({ render: () => <BrokenWidget /> }),
  Filter: defineReactComponent({ render: () => <h2>Filter</h2> }),
  Row: defineReactComponent({ events: ["press"], render: () => <li>Read only</li> }),
  Collapsible: defineReactComponent({ acceptsChildren: true, props: { open: { type: "boolean" } },
    render: ({ children, props }) => props.open === true ? <li>{children}</li> : <li>Summary</li> }),
  TagSwap: defineReactComponent({ acceptsChildren: true, props: { state: { type: "string" } },
    render: ({ children, props }) => props.state === "pending" ? <article>{children}</article> : <section>{children}</section> }),
  SplitView: defineReactComponent({ acceptsChildren: true,
    render: ({ children }) => <><section data-testid="view-main">{children}</section><aside data-testid="view-footer">Footer</aside></> }),
  PortalOuter: defineReactComponent({ acceptsChildren: true,
    render: ({ children }) => {
      if (mode.has("portalMany")) {
        if (!sharedPortalParent.isConnected) document.body.append(sharedPortalParent);
        return <div data-testid="outer-shell"><p>Shell</p>{sharedPortalDests.map((dest, index) => createPortal(mode.has("portalSwapMany") ? <SwapRoot>{children}</SwapRoot> : children, dest, index))}</div>;
      }
      if (mode.has("portalManyBody")) {
        for (const dest of sharedPortalDests) if (!dest.isConnected) document.body.append(dest);
        return <div data-testid="outer-shell"><p>Shell</p>{sharedPortalDests.map((dest, index) => createPortal(children, dest, index))}</div>;
      }
      if (mode.has("portalSwapBody")) {
        return <div data-testid="outer-shell"><p>Shell</p>{createPortal(<SwapRoot>{children}</SwapRoot>, document.body)}</div>;
      }
      if (mode.has("portalSwapTwo")) {
        if (!portalDest.isConnected) document.body.append(portalDest);
        if (!secondPortalDest.isConnected) document.body.append(secondPortalDest);
        return <div data-testid="outer-shell"><p>Shell</p>{createPortal(<SwapRoot>{children}</SwapRoot>, portalDest)}{createPortal(children, secondPortalDest)}</div>;
      }
      if (!portalDest.isConnected) document.body.append(portalDest);
      return <div data-testid="outer-shell"><p>Shell</p>{createPortal(mode.has("portalSwap") ? <SwapRoot>{children}</SwapRoot> : children, portalDest)}</div>;
    } }),
  TextSwap: defineReactComponent({ acceptsChildren: true, props: { state: { type: "string" } },
    render: ({ children, props }) => props.state === "pending" ? "Guardando…" : <section>{children}</section> }),
  NullSwap: defineReactComponent({ acceptsChildren: true, props: { state: { type: "string" } },
    render: ({ children, props }) => props.state === "pending" ? null : <section>{children}</section> }),
  Group: defineReactComponent({ acceptsChildren: true, props: { wrapper: { type: "string" } }, render: ({ children, props }) => {
    if (props.wrapper === "collapsed") return <article aria-label="Collapsed form" />;
    return props.wrapper === "article" ? <article>{children}</article> : <div>{children}</div>;
  } }),
  ObjectField: defineReactComponent({ props: formProps, render: ({ props, writeBinding }) =>
    <ObjectEditor label={String(props.label)} form={props.form as Draft} write={value => writeBinding("form", value)} /> }),
  Reason: defineReactComponent({ props: { hidden: { type: "boolean" } },
    render: ({ props }) => <p hidden={props.hidden === true}>Rejection reason required</p> }),
  Status: defineReactComponent({ props: statusProps, render: ({ props }) =>
    <p role="status" aria-label="Save status" data-slot={String(props.slot ?? "saving")}>{statusText(props)}</p> }),
  Field: defineReactComponent({ props, render: ({ props, writeBinding }) =>
    <input type={String(props.kind ?? "text")} aria-label={String(props.label)} value={String(props.value)} onChange={event => writeBinding("value", event.target.value)} /> }),
  Commit: defineReactComponent({ props: buttonProps, events: ["press"], render: ({ props, emit }) =>
    mode.has("stableCallbacks") ? <CommitButton props={props} emit={emit} /> :
      <button disabled={props.disabled === true} onClick={() => emit("press")}>{String(props.label ?? "Save")}</button> }),
};
const host = document.createElement("main");
const target = document.createElement("section");
const receipt = document.createElement("output");
const reverse = document.createElement("button");
reverse.textContent = "Reverse";
host.append(reverse, target, receipt);
if (mode.has("shadow")) {
  const shadowHost = document.createElement("div");
  document.body.replaceChildren(shadowHost);
  shadowHost.attachShadow({ mode: "open" }).append(host);
} else document.body.replaceChildren(host);
if (mode.has("namedHost")) {
  const named = document.createElement("iframe");
  named.name = "host";
  document.body.append(named);
}
(window as unknown as { moveHost: (connected: boolean) => void }).moveHost = connected => {
  if (connected) document.body.append(host);
  else host.remove();
};
async function commit(args: Record<string, unknown>, context?: ActionContext) {
  if (mode.has("suspense") && context?.signal) {
    context.signal.addEventListener("abort", () => {
      const fixture = window as unknown as { suspenseAborted?: boolean; abortCount?: number };
      fixture.suspenseAborted = true;
      fixture.abortCount = (fixture.abortCount ?? 0) + 1;
    });
  }
  if (mode.has("lateReject")) {
    return new Promise<void>((_, reject) => {
      (window as unknown as { rejectSave?: (error: Error) => void }).rejectSave = error => reject(error);
    });
  }
  const body = JSON.stringify(args, (_key, value) => value instanceof Map ? Object.fromEntries(value) : value);
  if (mode.has("network")) {
    const response = await fetch("/fixture/change", {
      method: "POST", headers: { "Idempotency-Key": context!.idempotencyKey }, body, signal: context?.signal,
    });
    if (response.status === 409) throw Object.assign(new Error("Save conflict."), { code: "CONFLICT" });
    if (!response.ok) throw new Error("Save failed.");
  }
  receipt.textContent = body;
  if (mode.has("suspense")) (window as unknown as { suspenseSaved?: boolean }).suspenseSaved = true;
}
let records = mode.has("manyRows")
  ? Array.from({ length: 500 }, (_, index) => ({ code: index + 1, customer: { name: `Row ${index + 1}` } }))
  : [{ code: 1, customer: { name: "First" } }, { code: 2, customer: { name: "Second" } }];
let revise: (next: UISpec, data: Record<string, unknown>) => void;
const notice = document.createElement("span");
notice.setAttribute("role", "alert");
host.append(notice);
const invalid = (error: unknown) => {
  notice.textContent = error instanceof Error && "path" in error ? `${error.path}: ${error.message}` : String(error);
};
const reactOnError = (error: unknown) => {
  const fixture = window as unknown as { onErrorCalls?: number };
  fixture.onErrorCalls = (fixture.onErrorCalls ?? 0) + 1;
  if (mode.has("throwingError")) throw new Error("Host onError failed");
  invalid(error);
};
// Hold deferred host errors so a test can commit a revision before delivery.
const holdErrorTimers = () => {
  const fixture = window as unknown as { releaseErrorTimers?: () => void };
  const real = window.setTimeout;
  const invoke = real as unknown as (handler: TimerHandler, timeout?: number, ...args: unknown[]) => number;
  const held: Array<() => void> = [];
  let queued!: () => void;
  const ready = new Promise<void>(resolve => { queued = resolve; });
  window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    if (timeout === 0) {
      held.push(() => invoke(handler, timeout, ...args));
      queued();
      return 0;
    }
    return invoke(handler, timeout, ...args);
  }) as typeof window.setTimeout;
  fixture.releaseErrorTimers = () => {
    window.setTimeout = real;
    fixture.releaseErrorTimers = undefined;
    for (const run of held.splice(0)) run();
    return new Promise<void>(resolve => invoke(resolve, 0));
  };
  return ready;
};
document.addEventListener("keydown", event => {
  const next = structuredClone(spec);
  const blocks = next.root.children!;
  switch (event.key) {
    case "F5": {
      const repeat = blocks[1]!.repeat!;
      const save = repeat.template.children![2]!;
      const status = repeat.template.children![3]!;
      if (event.altKey && event.shiftKey && !event.ctrlKey) {
        status.props = { rejectPending: true };
        break;
      }
      if (event.ctrlKey) {
        if (mode.has("sharedStatus")) {
          repeat.state!.alternateStatus = "idle";
          repeat.template.children!.find(child => child.id === "alternate")!.on!.press!.status = "alternateStatus";
          repeat.template.children!.push({ type: "Status", props: { slot: "alternateStatus" }, bind: { text: "state.alternateStatus" } });
          break;
        }
        const rejectIdle = event.altKey && mode.has("rejectIdle");
        repeat.state!.saving2 = "idle";
        save.on!.press!.status = "saving2";
        status.bind!.text = "state.saving2";
        status.props = { slot: "saving2", rejectPending: event.altKey && !rejectIdle };
        if (mode.has("reuseStatus")) {
          const preview = structuredClone(save);
          preview.id = "preview";
          preview.props = { label: "Preview" };
          preview.on!.press!.status = "saving";
          const previous: UISpec["root"] = { type: "Status", id: "preview-status", bind: { text: "state.saving" } };
          if (rejectIdle) previous.conditions = { rejectIdle: { from: "state.form.draft", equals: "approved" } };
          repeat.template.children!.push(preview, previous);
        }
      }
      if (event.shiftKey) save.on!.press!.args!.text = { from: mode.has("stableCallbacks") ? "item.customer.name" : "state.form.selection" };
      if (event.altKey && !event.ctrlKey) save.conditions!.disabled = { from: "state.form.selection", equals: "" };
      break;
    }
    case "F2": blocks.reverse(); break;
    case "F3": blocks.pop(); break;
    case "F4": blocks.unshift({ type: "Missing" }); break;
    case "F6": next.catalogVersion = "incompatible"; break;
    case "F7": blocks[1]!.repeat!.template.children!.push({ type: "BrokenPreview" }); break;
    case "F8": blocks.push({ id: "extra-filter", type: "Filter" }); break;
    case "F9": {
      const repeat = blocks[1]!.repeat!;
      delete repeat.state!.saving;
      repeat.template.children = repeat.template.children!.filter(node => node.type !== "Status" && node.type !== "Commit");
      if (!event.shiftKey) blocks.push({ type: "BrokenWidget" });
      if (event.ctrlKey) blocks.push({ type: "Filter", id: "another-filter" });
      break;
    }
    case "F10": blocks[1]!.repeat!.template.children![0]!.props = { kind: "number" }; break;
    case "F11": break;
    case "F12": next.root.props = { wrapper: "article" }; break;
    case "F1": next.root.props = { wrapper: "collapsed" }; break;
    default: return;
  }
  event.preventDefault();
  const data = ["F4", "F8", "F11"].includes(event.key) ? {} : { queue: { records } };
  try { revise(event.key === "F11" ? spec : next, data); } catch (error) { invalid(error); }
});
if (mode.has("native")) {
  const view = dom.mount(target, spec, { data: { queue: { records } } });
  revise = next => view.updateSpec(next);
  reverse.onclick = () => view.updateData({ queue: { records: records = [...records].reverse() } });
} else {
  const frame = mode.has("iframe") ? document.body.appendChild(document.createElement("iframe")) : undefined;
  if (frame) Object.assign(frame.style, { width: "480px", height: "320px" });
  const shadowRoot = mode.has("shadowRoot")
    ? target.appendChild(document.createElement("div")).attachShadow({ mode: "open" }) : undefined;
  const readOnlyList = mode.has("readonly") || mode.has("switchStatic") || mode.has("collapsed")
    ? target.appendChild(document.createElement("ul")) : undefined;
  const templateRoot = mode.has("templateRoot") ? document.createElement("template").content : undefined;
  const aux = mode.has("auxDocument") ? window.open("", "_blank") : null;
  const rootTarget = aux?.document ?? frame?.contentDocument?.body ?? shadowRoot ?? readOnlyList ?? templateRoot ?? target;
  const root = createRoot(rootTarget);
  if (mode.has("manyRows")) {
    const fixture = window as unknown as { markerSetStateCalls?: number };
    fixture.markerSetStateCalls = 0;
    const original = Component.prototype.setState;
    Component.prototype.setState = function (this: Component<unknown, { markerReady?: boolean }>, partial: unknown, callback?: () => void) {
      const value = typeof partial === "function"
        ? (partial as (state: { markerReady?: boolean }) => { markerReady?: boolean } | null)({ markerReady: false })
        : partial as { markerReady?: boolean } | null;
      if (value?.markerReady === true) fixture.markerSetStateCalls = (fixture.markerSetStateCalls ?? 0) + 1;
      return original.call(this, partial as never, callback);
    } as typeof Component.prototype.setState;
  }
  let portalTarget: HTMLElement | undefined = mode.has("portal")
    ? document.body.appendChild(document.createElement("aside"))
    : mode.has("portalBody") || mode.has("portalPair") || mode.has("portalDirect") ? document.body : undefined;
  if (mode.has("portalInRoot")) {
    const secondHost = document.body.appendChild(document.createElement("div"));
    const secondRoot = createRoot(secondHost);
    flushSync(() => {
      secondRoot.render(<div ref={node => { if (node) portalTarget = node; }} />);
    });
  }
  let current = mode.has("readonly") ? readOnlySpec
    : mode.has("switchStatic") ? switchingSpec
    : mode.has("collapsed") ? collapsedSpec
    : mode.has("tagSwap") ? tagSwapSpec
    : mode.has("textSwap") ? textSwapSpec
    : mode.has("portalOuter") || mode.has("portalMany") || mode.has("portalManyBody") || mode.has("portalSwap") || mode.has("portalSwapBody") || mode.has("portalSwapTwo") ? portalOuterSpec
    : mode.has("nullSwap") ? nullSwapSpec
    : mode.has("footer") ? footerSpec : spec;
  let portalSection: HTMLElement | undefined;
  const render = (data: Record<string, unknown> = { queue: { records } }) => {
    const view = <UnfolView catalog={catalog} onError={reactOnError} onInvalidSpec={invalid} spec={current} components={components} actions={{ commit: reactCommitAction }} data={data} />;
    const content = mode.has("suspense")
      ? <SuspenseHost spec={current} data={data} unmount={() => root.unmount()} />
      : mode.has("nested") ? <section>{view}</section> : view;
    const portalContent = mode.has("portalPair") ? <>
      <UnfolView catalog={catalog} onError={reactOnError} onInvalidSpec={invalid} spec={current} components={components} actions={{ commit: reactCommitAction }} data={{ queue: { records: records.slice(0, 1) } }} />
      <UnfolView catalog={catalog} onError={reactOnError} onInvalidSpec={invalid} spec={current} components={components} actions={{ commit: reactCommitAction }} data={{ queue: { records: records.slice(1, 2) } }} />
    </> : content;
    root.render(portalTarget
      ? mode.has("portalDirect")
        ? createPortal(portalContent, portalTarget)
        : createPortal(<section
            ref={node => { if (node) portalSection = node; }}>{portalContent}</section>, portalTarget)
      : content);
  };
  revise = (next, data) => { current = next; render(data); };
  (window as unknown as { setStatic: () => void }).setStatic = () => {
    current = readOnlySpec;
    render();
  };
  reverse.onclick = () => { records = [...records].reverse(); render(); };
  render();
  (window as unknown as { unmountView: () => void }).unmountView = () => root.unmount();
  (window as unknown as { movePortalTarget: (where: string) => void }).movePortalTarget = where => {
    if (!portalTarget) return;
    if (where === "detached") portalTarget.remove();
    else if (where === "body") document.body.append(portalTarget);
    else {
      let aside = document.getElementById("moved-portal");
      if (!aside) {
        aside = document.createElement("aside");
        aside.id = "moved-portal";
        document.body.append(aside);
      }
      aside.append(portalTarget);
    }
  };
  (window as unknown as { removePortalTop: () => void }).removePortalTop = () => {
    portalSection?.remove();
  };
  (window as unknown as { removeVisibleRoot: () => void }).removeVisibleRoot = () => {
    const marker = document.querySelector("template[data-unfol-marker]");
    let node = marker?.previousElementSibling ?? null;
    while (node && node.hasAttribute("data-unfol-marker")) node = node.previousElementSibling;
    node?.remove();
  };
  (window as unknown as { removeFooter: () => void }).removeFooter = () => {
    document.querySelector("[data-testid=view-footer]")?.remove();
  };
  (window as unknown as { removeViewMain: () => void }).removeViewMain = () => {
    document.querySelector("[data-testid=view-main]")?.remove();
  };
  (window as unknown as { removeOuterShell: () => void }).removeOuterShell = () => {
    document.querySelector("[data-testid=outer-shell]")?.remove();
  };
  (window as unknown as { removePortalDest: () => void }).removePortalDest = () => {
    document.getElementById("inner-portal")?.remove();
  };
  (window as unknown as { movePortalDestToIframe: () => void }).movePortalDestToIframe = () => {
    const frame = document.createElement("iframe");
    frame.id = "portal-iframe";
    document.body.append(frame);
    frame.contentDocument!.body.append(document.getElementById("inner-portal")!);
  };
  (window as unknown as { removePortalIframe: () => void }).removePortalIframe = () => {
    document.getElementById("portal-iframe")?.remove();
  };
  (window as unknown as { navigatePortalIframe: () => void }).navigatePortalIframe = () => {
    const frame = document.getElementById("portal-iframe") as HTMLIFrameElement | null;
    if (frame) frame.srcdoc = "<p>navigated</p>";
  };
  (window as unknown as { navigatePortalIframeHeld: () => void }).navigatePortalIframeHeld = () => {
    const frame = document.getElementById("portal-iframe") as HTMLIFrameElement | null;
    if (frame) frame.srcdoc = '<img src="/held-image">';
  };
  (window as unknown as { navigateDirectIframe: () => void }).navigateDirectIframe = () => {
    const frame = document.querySelector("iframe") as HTMLIFrameElement | null;
    if (frame) frame.srcdoc = "<p>navigated</p>";
  };
  (window as unknown as { navigateDirectIframeHeld: () => void }).navigateDirectIframeHeld = () => {
    const frame = document.querySelector("iframe") as HTMLIFrameElement | null;
    if (frame) frame.srcdoc = '<img src="/held-image">';
  };
  (window as unknown as { navigatePortalIframeSandbox: () => void }).navigatePortalIframeSandbox = () => {
    const frame = document.getElementById("portal-iframe") as HTMLIFrameElement | null;
    if (frame) {
      frame.setAttribute("sandbox", "");
      frame.srcdoc = "<p>opaque</p>";
    }
  };
  (window as unknown as { setPortalSwapMode: (mode: string) => void }).setPortalSwapMode = mode => {
    for (const setter of portalSwapSetters) setter(mode);
  };
  (window as unknown as { removeSharedPortalParent: () => void }).removeSharedPortalParent = () => {
    document.getElementById("shared-portal-parent")?.remove();
  };
  (window as unknown as { restoreSharedPortalParent: () => void }).restoreSharedPortalParent = () => {
    document.body.append(sharedPortalParent);
  };
  (window as unknown as { adoptSecondDestToIframe: () => void }).adoptSecondDestToIframe = () => {
    const frame = document.createElement("iframe");
    frame.id = "portal-iframe";
    document.body.append(frame);
    frame.contentDocument!.body.append(secondPortalDest);
  };
  (window as unknown as { adoptLastSharedDestToIframe: () => void }).adoptLastSharedDestToIframe = () => {
    const frame = document.createElement("iframe");
    frame.id = "portal-iframe";
    document.body.append(frame);
    frame.contentDocument!.body.append(sharedPortalDests[sharedPortalDests.length - 1]!);
  };
  (window as unknown as { wrapPortalDest: () => void }).wrapPortalDest = () => {
    const dest = document.getElementById("inner-portal")!;
    const wrapper = document.createElement("aside");
    wrapper.id = "portal-wrapper";
    dest.before(wrapper);
    wrapper.append(dest);
  };
  (window as unknown as { removePortalWrapper: () => void }).removePortalWrapper = () => {
    document.getElementById("portal-wrapper")?.remove();
  };
  (window as unknown as { movePortalDest: () => void }).movePortalDest = () => {
    const dest = document.getElementById("inner-portal")!;
    const target = document.createElement("aside");
    target.id = "moved-dest-parent";
    document.body.append(target);
    target.append(dest);
  };
  (window as unknown as { movePortalWrapper: () => void }).movePortalWrapper = () => {
    const wrapper = document.getElementById("portal-wrapper")!;
    const target = document.createElement("aside");
    target.id = "moved-wrapper-parent";
    document.body.append(target);
    target.append(wrapper);
  };
  (window as unknown as { attachShadowDest: () => void }).attachShadowDest = () => {
    const dest = document.getElementById("inner-portal")!;
    const host = document.createElement("div");
    host.id = "shadow-dest-host";
    document.body.append(host);
    host.attachShadow({ mode: "open" }).append(dest);
  };
  (window as unknown as { removeShadowHost: () => void }).removeShadowHost = () => {
    document.getElementById("shadow-dest-host")?.remove();
  };
  (window as unknown as { insertSiblingAside: () => void }).insertSiblingAside = () => {
    const marker = document.querySelector("template[data-unfol-marker]")!;
    const aside = document.createElement("aside");
    aside.setAttribute("data-testid", "foreign-aside");
    marker.parentNode!.insertBefore(aside, marker);
  };
  (window as unknown as { removeForeignAside: () => void }).removeForeignAside = () => {
    document.querySelector("[data-testid=foreign-aside]")?.remove();
  };
  (window as unknown as { removeAllRows: () => void }).removeAllRows = () => {
    records = [];
    render();
  };
  (window as unknown as { restoreRows: () => void }).restoreRows = () => {
    records = [{ code: 1, customer: { name: "First" } }, { code: 2, customer: { name: "Second" } }];
    render();
  };
  (window as unknown as { makeStaticActions: () => void }).makeStaticActions = () => {
    const next = structuredClone(current);
    const strip = (node: UISpec["root"]) => {
      delete node.on;
      node.children?.forEach(strip);
      if (node.repeat) strip(node.repeat.template);
    };
    strip(next.root);
    next.root.props = { ...(next.root.props ?? {}), wrapper: "article" };
    current = next;
    render();
  };
  (window as unknown as { moveRootContainerToIframe: () => void }).moveRootContainerToIframe = () => {
    const frame = document.createElement("iframe");
    frame.id = "portal-iframe";
    document.body.append(frame);
    frame.contentDocument!.body.append(target);
  };
  (window as unknown as { moveRootContainerToAux: () => void }).moveRootContainerToAux = () => {
    const aux = window.open("", "_blank");
    (window as unknown as { __auxWindow?: Window | null }).__auxWindow = aux;
    aux?.document.body.append(target);
  };
  (window as unknown as { closeAuxWindow: () => void }).closeAuxWindow = () => {
    (aux ?? (window as unknown as { __auxWindow?: Window | null }).__auxWindow)?.close();
  };
  (window as unknown as { removeViewContainer: () => void }).removeViewContainer = () => {
    // Remove the nearest container React rendered, without unmounting the root.
    (portalTarget ?? target).firstElementChild?.remove();
  };
  (window as unknown as { mutateDetachedView: () => void }).mutateDetachedView = () => {
    const container = (portalTarget ?? target).firstElementChild;
    container?.setAttribute("data-mutated", "true");
    (portalTarget ?? target).append(document.createElement("i"));
  };
  (window as unknown as { removeFirstRow: () => void }).removeFirstRow = () => {
    records = records.slice(1);
    render();
  };
  (window as unknown as { addStateField: () => void }).addStateField = () => {
    const next = structuredClone(current);
    const repeat = next.root.children?.[1]?.repeat;
    if (repeat) {
      repeat.state = { ...(repeat.state ?? {}), added: "new" };
      repeat.template.children!.push({ id: "revision", type: "Filter" });
    }
    current = next;
    render();
  };
  (window as unknown as { holdErrorTimers: () => void }).holdErrorTimers = holdErrorTimers;
  if (mode.has("suspense")) {
    (window as unknown as { suspense: SuspenseControl }).suspense = {
      hide: () => suspenseControl!.hide(),
      show: () => suspenseControl!.show(),
      unmount: () => suspenseControl!.unmount(),
    };
  }
}
