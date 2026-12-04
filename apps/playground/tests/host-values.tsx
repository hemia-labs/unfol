import { createRoot } from "react-dom/client";
import { UnfolView } from "@unfol/react";
import { createUnfol, type UISpec } from "@unfol/runtime";

const params = new URLSearchParams(location.search);
const schemaVersion = params.get("version") ?? "1.2";
const modern = schemaVersion === "1.2";
const iframe = document.body.appendChild(document.createElement("iframe"));
const realm = iframe.contentWindow as Window & typeof globalThis;
const records = realm.JSON.parse('[{"id":"A"}]') as { id: string }[];
const collection = params.get("collision");
const fieldOrder = params.get("fieldOrder");
const sharedChanges = params.get("sharedChanges");
const removeSharedField = params.has("removeSharedField");
const declareSharedField = params.has("declareSharedField");
const retainedCollection = params.get("retainedCollection");
const declareCollectionField = params.has("declareCollectionField");
const acrossArrays = params.has("acrossArrays");
const editing = params.has("edit") || collection !== null || fieldOrder !== null || sharedChanges !== null || retainedCollection !== null;
const wrapped = params.has("cause") || collection !== null || fieldOrder !== null;
const reordering = params.has("reorder");
const selecting = params.has("select");
const orders: { id: string; note?: string }[] = [
  { id: "A", note: "A default" },
  { id: "B", note: "B local draft" },
];
const binaryCollection = params.get("binary");
function sensorPacket() {
  const buffer = new ArrayBuffer(4);
  const reading = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  bytes[0] = 3;
  const cause = binaryCollection === "set" ? new realm.Set([reading]) : new realm.Map([["reading", reading]]);
  const error = Object.assign(new Error("Sensor reading", { cause }), { code: "SENSOR" });
  return { bytes, error };
}
const packet = binaryCollection ? sensorPacket() : undefined;
const graph = { text: "initial", records, alias: records, self: null as unknown };
if (!removeSharedField && !declareSharedField) graph.self = graph;
const { text: _text, ...graphWithoutText } = graph;
const state: Record<string, unknown> = fieldOrder || sharedChanges ? {} : selecting ? { featured: orders[0], selection: orders[0] }
  : reordering ? { orders } : wrapped ? { validation: new Error("Invalid draft", { cause: graph }) } : { graph };
const retainedDraft = { ...graph, ...(params.has("unkeyed") ? {} : { id: "A" }), self: null };
function retainedRows(draft: typeof retainedDraft) {
  if (retainedCollection === "map") return new Map([[draft.id, draft]]);
  if (retainedCollection === "set") return new Set([draft]);
  return params.has("repeated") ? [draft, draft] : [draft];
}
type AliasForm = { selected: { id?: string }; summary: ReturnType<typeof retainedRows> };
if (declareCollectionField) state.form = { selected: { id: retainedDraft.id }, summary: retainedRows(retainedDraft) };
else if (retainedCollection) Object.assign(state, { graph: retainedDraft, summary: retainedRows(retainedDraft) });
if (acrossArrays) state.otherSummary = [retainedDraft];
if (sharedChanges) {
  const keys = sharedChanges === "reverse" ? ["otherGraph", "graph"] : ["graph", "otherGraph"];
  for (const key of keys) state[key] = declareSharedField ? graphWithoutText : graph;
}
if (collection) state.otherValidation = new Error("Other invalid draft", { cause: graph });
function setValidationCauses(primary: unknown, secondary: unknown) {
  const entries = [
    ["validation", new Error("Invalid draft", { cause: primary })],
    ["otherValidation", new Error("Other invalid draft", { cause: secondary })],
  ];
  Object.assign(state, Object.fromEntries(fieldOrder === "reverse" ? entries.reverse() : entries));
}
if (fieldOrder) {
  const parent = { child: { id: "A", text: "initial" } };
  setValidationCauses(parent, parent);
}
const draftPath = declareCollectionField ? "state.form.selected" : removeSharedField || declareSharedField ? "state.otherGraph" : fieldOrder ? "state.validation.cause.child"
  : wrapped ? "state.validation.cause" : "state.graph";
const data = { label: "Save A", records, packet };
const args = binaryCollection ? { value: { from: "data.packet" } }
  : selecting ? { value: { from: "state.selection" } } : reordering ? { value: { from: "state.orders" } } : modern ? { value: { from: draftPath } } : { value: { from: "data.records" } };
const spec: UISpec = { schemaVersion, id: "orders", root: { type: "Button", bind: { text: "data.label" },
  on: { press: { action: "save", args } } } };
const button = spec.root;
if (retainedCollection) button.on!.press!.args!.summary = { from: declareCollectionField ? "state.form.summary" : "state.summary" };
const editor: UISpec["root"] = declareCollectionField ? { type: "AliasEditor", bind: { model: "state.form" } }
  : { type: "Field", bind: { value: draftPath + ".text" } };
if (editing) spec.root = { type: "Group", children: [
  ...(declareSharedField ? [] : [editor]), button,
] };
if (reordering) spec.root = { type: "Group", children: [
  { type: "Reorder", bind: { orders: "state.orders" } }, button,
] };
if (selecting) spec.root = { type: "Group", children: [
  { type: "Choose", bind: { selection: "state.selection" } }, button,
] };
const chooseProps = { selection: { type: "object" as const, editable: true } };
const reorderProps = { orders: { type: "array" as const, editable: true } };
const fieldProps = { value: { type: "string" as const, editable: true } };
const aliasProps = { model: { type: "object" as const, editable: true } };
function editedAlias(value: unknown) {
  const form = structuredClone(value as AliasForm);
  const row = form.summary.values().next().value!;
  row.text = "express";
  return { ...form, selected: row };
}
const contract = { events: ["press"], props: { text: { type: "string" as const } } };
const main = document.querySelector("main")!;
const actions = { save({ value, summary }: Record<string, unknown>) {
  if (retainedCollection) {
    const rows = summary as ReturnType<typeof retainedRows>;
    document.querySelector("output")!.textContent = rows.values().next().value?.text ?? "absent";
    return;
  }
  if (binaryCollection) {
    const { bytes, error } = value as ReturnType<typeof sensorPacket>;
    const reading = (error.cause as Map<string, DataView> | Set<DataView>).values().next().value!;
    reading.setUint8(0, 9);
    document.querySelector("output")!.textContent = [error.code, bytes[0], bytes.buffer === reading.buffer].join(" / ");
    return;
  }
  if (selecting) {
    const selection = value as (typeof orders)[number];
    const selected = (summary as { selected: (typeof orders)[number] } | undefined)?.selected;
    document.querySelector("output")!.textContent = [
      selection.id, selection.note ?? "no note", selected?.id ?? "absent", selected?.note ?? "no note",
    ].join(" / ");
    return;
  }
  if (reordering) {
    const live = value as typeof orders;
    const selected = (summary as { selected: (typeof orders)[number] } | undefined)?.selected;
    document.querySelector("output")!.textContent = [live.map(order => order.id).join(","), selected?.id ?? "absent",
      selected === live.find(order => order.id === "A")].join(" / ");
    return;
  }
  const accepted = value as typeof graph;
  if (sharedChanges) {
    type Draft = typeof graph & { method: string };
    const report = summary as { shipping: Draft; billing: Draft } | undefined;
    document.querySelector("output")!.textContent = report
      ? [accepted.text, report.shipping.method, report.billing.method, report.shipping === accepted && report.billing === accepted].join(" / ")
      : `${accepted.text} / absent`;
    return;
  }
  if (fieldOrder) {
    const report = summary as { selected: { text: string }; map: Map<object, string>; set: Set<object> } | undefined;
    document.querySelector("output")!.textContent = report
      ? [accepted.text, report.selected.text, report.map.has(accepted), report.set.has(accepted)].join(" / ")
      : `${accepted.text} / absent`;
    return;
  }
  if (collection) {
    const report = summary instanceof Map
      ? [...summary.values()].join(",") + " / " + summary.has(accepted)
      : summary instanceof Set ? summary.size + " / " + summary.has(accepted) : "absent";
    document.querySelector("output")!.textContent = accepted.text + " / " + report;
    return;
  }
  if (editing) {
    const selected = (summary as { selected: typeof graph } | undefined)?.selected;
    const self = accepted.self as typeof graph;
    document.querySelector("output")!.textContent = [accepted.text, self.text, self === accepted,
      selected?.text ?? "absent", selected === accepted].join(" / ");
    return;
  }
  document.querySelector("output")!.textContent = modern
    ? [accepted.records[0]!.id, accepted.self === accepted, accepted.alias === accepted.records].join(" / ")
    : (value as typeof records)[0]!.id;
} };
function invalid(error: unknown) { document.querySelector('[role="alert"]')!.textContent = String(error); }
let revise: (input: UISpec) => void;
let patch: (data: Record<string, unknown>) => void;
const revised = structuredClone(spec);
revised.state = { added: "revision" };
if (declareSharedField) revised.root.children!.unshift(editor);
else if (editing || reordering || selecting) revised.root.children![1]!.on!.press!.args!.summary = { from: "state.summary" };
if (params.has("native")) {
  const view = createUnfol({ actions, components: {
    Group: { acceptsChildren: true, mount: () => ({ element: document.createElement("section") }) },
    AliasEditor: { props: aliasProps, mount({ props, writeBinding }) {
      const element = document.createElement("button");
      element.textContent = "Edit shared draft";
      element.onclick = () => writeBinding("model", editedAlias(props.model));
      return { element };
    } },
    Field: { props: fieldProps, mount({ props, writeBinding }) {
      const element = document.createElement("input");
      element.value = String(props.value);
      element.oninput = () => writeBinding("value", element.value);
      return { element, update(next) { element.value = String(next.value); } };
    } },
    Choose: { props: chooseProps, mount({ writeBinding }) {
      const element = document.createElement("button");
      element.textContent = "Choose B";
      element.onclick = () => writeBinding("selection", orders[1]);
      return { element };
    } },
    Reorder: { props: reorderProps, mount({ props, writeBinding }) {
      const element = document.createElement("button");
      element.textContent = "Reverse orders";
      element.onclick = () => writeBinding("orders", [...props.orders as typeof orders].reverse());
      return { element };
    } },
    Button: { ...contract, mount({ props, emit }) {
    const element = document.createElement("button");
    element.textContent = String(props.text);
    element.onclick = () => emit("press");
    return { element };
  } } } }).mount(main, spec, { data, state });
  revise = input => view.updateSpec(input);
  patch = next => view.updateData(next);
} else {
  const root = createRoot(main);
  const components: React.ComponentProps<typeof UnfolView>["components"] = {
    Group: { acceptsChildren: true, render: ({ children }) => <section>{children}</section> },
    AliasEditor: { props: aliasProps, render: ({ props, writeBinding }) =>
      <button onClick={() => writeBinding("model", editedAlias(props.model))}>Edit shared draft</button> },
    Field: { props: fieldProps, render: ({ props, writeBinding }) =>
      <input value={String(props.value)} onChange={event => writeBinding("value", event.target.value)} /> },
    Choose: { props: chooseProps, render: ({ writeBinding }) =>
      <button onClick={() => writeBinding("selection", orders[1])}>Choose B</button> },
    Reorder: { props: reorderProps, render: ({ props, writeBinding }) =>
      <button onClick={() => writeBinding("orders", [...props.orders as typeof orders].reverse())}>Reverse orders</button> },
    Button: { ...contract,
    render: ({ props, emit }) => <button onClick={() => emit("press")}>{String(props.text)}</button> } };
  const render = (input: UISpec, data: Record<string, unknown>) => root.render(
    <UnfolView spec={input} data={data} initialState={state} components={components} actions={actions} onInvalidSpec={invalid} />);
  render(spec, data);
  revise = input => render(input, data);
  patch = next => render(revised, next);
}
let attemptedCollision = false;
let changedChildType = false;
let attemptedSharedChanges = false;
let declaredOnFirstRoute = false;
document.querySelector<HTMLButtonElement>("#revise")!.onclick = () => {
  let next = revised;
  if (declareCollectionField) {
    const form = state.form as AliasForm;
    state.form = { ...form, selected: { ...retainedDraft } };
    next = structuredClone(spec);
    const save = next.root.children![1]!;
    delete save.bind;
    save.props = { text: "Save after revision" };
  } else if (retainedCollection) {
    const { text: _text, ...remaining } = retainedDraft;
    const replacement = params.has("changeType") ? { ...remaining, text: null } : remaining;
    const { id: _id, ...unkeyed } = retainedDraft;
    const summary = params.has("dropId") ? (acrossArrays ? [unkeyed] : [null, unkeyed])
      : params.has("splitReference") ? [replacement, { ...retainedDraft }] : retainedRows({ ...retainedDraft });
    Object.assign(state, { graph: replacement, summary });
    if (acrossArrays) state.otherSummary = [null];
    next = structuredClone(spec);
    next.root = next.root.children![1]!;
  } else if (declareSharedField) {
    Object.assign(state, { graph: declaredOnFirstRoute ? { ...graph } : graphWithoutText, otherGraph: { ...graph } });
    next = structuredClone(revised);
    if (!declaredOnFirstRoute) {
      const save = next.root.children![1]!;
      delete save.bind;
      save.props = { text: "Save after first revision" };
      declaredOnFirstRoute = true;
    }
  } else if (removeSharedField) {
    Object.assign(state, { graph: graphWithoutText, otherGraph: { ...graph } });
    next = structuredClone(spec);
    next.root = next.root.children![1]!;
  } else if (sharedChanges) {
    const shipping = { ...graph, method: "delivery" };
    const billing = { ...graph, method: attemptedSharedChanges ? "delivery" : "pickup" };
    Object.assign(state, { graph: shipping, otherGraph: billing, summary: { shipping, billing } });
    attemptedSharedChanges = true;
    document.querySelector('[role="alert"]')!.textContent = "";
    next = structuredClone(revised);
  } else if (fieldOrder) {
    if (!changedChildType) {
      setValidationCauses({ child: "loading" }, { child: { id: "A", text: "default" } });
      changedChildType = true;
      next = structuredClone(spec);
      const save = next.root.children![1]!;
      delete save.bind;
      save.props = { text: "Save after first revision" };
    } else {
      const child = { id: "A", text: "proposed" };
      const parent = { child };
      setValidationCauses(parent, parent);
      state.summary = { selected: child, map: new Map([[child, "detail"]]), set: new Set([child]) };
    }
  } else if (collection) {
    const shipping = { text: "shipping" };
    const billing = { text: "billing" };
    state.validation = new Error("Invalid draft", { cause: shipping });
    state.otherValidation = new Error("Other invalid draft", { cause: billing });
    const other = attemptedCollision ? { text: "separate" } : billing;
    state.summary = collection === "map" ? new Map([[shipping, "shipping"], [other, "billing"]]) : new Set([shipping, other]);
    attemptedCollision = true;
    document.querySelector('[role="alert"]')!.textContent = "";
    next = structuredClone(revised);
  } else if (editing) state.summary = { selected: graph };
  if (reordering || selecting) state.summary = { selected: orders[0] };
  if (selecting) delete orders[0]!.note;
  try { revise(next); } catch (error) { invalid(error); }
};
document.querySelector<HTMLButtonElement>("#patch")!.onclick = () => {
  try {
    records[0]!.id = "B";
    patch(modern ? { ...data, label: "Save B", nested: new Map([[1, new Uint8Array(new SharedArrayBuffer(4))]]) }
      : { records, label: null });
  } catch (error) { invalid(error); }
};
