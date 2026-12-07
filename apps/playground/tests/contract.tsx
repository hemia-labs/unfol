import { createGenerator, type Catalog } from "@unfol/generator";
import { createUnfol, MountError, type MountContext, type UISpec } from "@unfol/runtime";
import { UnfolView, type ReactComponentContext } from "@unfol/react";
import { createRoot } from "react-dom/client";

const mode = new URLSearchParams(location.search);
const catalog: Catalog = {
  version: "maintenance/1",
  components: {
    InspectionList: { acceptsChildren: true },
    InspectionCard: {
      props: {
        fields: { type: "array", items: { type: "string" }, required: true },
        readings: { type: "array", items: { type: "object" }, required: true },
        status: { type: "string" },
      },
      constraints: [{ fields: "fields", records: "readings" }],
      events: ["approve"],
      eventActions: { approve: ["maintenance.recordInspection"] },
    },
  },
  actions: {
    "maintenance.discardInspection": {
      description: "Discard an inspection.",
      args: { equipment: { type: "string" } },
    },
  },
};
catalog.components.InspectionEditor = { props: {
  note: { type: "string", editable: true },
  fields: { type: "array", items: { type: "string" }, editable: true },
} };
catalog.actions["maintenance.recordInspection"] = {
  description: "Record a reviewed equipment inspection.",
  args: { equipment: { type: "string" } },
  result: mode.has("sparseResult") ? { type: "array", items: { type: "string" } }
    : { type: "object", properties: { receipt: { type: "string" } } },
};

const input: UISpec = {
  id: "inspection",
  schemaVersion: "1.2",
  state: { status: "idle" },
  root: {
    type: "InspectionCard",
    props: { fields: ["pressure"] },
    bind: { readings: "data.readings", status: "state.status" },
    on: { approve: {
      action: "maintenance.recordInspection", status: "status", args: { equipment: { from: "data.equipment" } },
    } },
  },
};

const inspectionShape = {
  equipment: { type: "string" },
  fields: { type: "array", items: { type: "string" } },
  readings: { type: "array", items: { type: "object", properties: {
    pressure: { type: "number" }, temperature: { type: "number" },
  } } },
} as const;
function inspection(equipment: string, pressure: number) {
  return { equipment, fields: ["pressure"], readings: [{ pressure, temperature: 23 }] };
}
const inspectionData = inspection("pump-42", 18);
const repeated = mode.has("repeat");
const dataShape = repeated
  ? { inspections: { type: "array", items: { type: "object", properties: inspectionShape } } } as const
  : inspectionShape;
const data = repeated ? { inspections: [inspectionData, inspection("pump-43", 19)] } : inspectionData;

function summarize(props: Record<string, unknown>) {
  const fields = props.fields as string[];
  const readings = props.readings as Record<string, unknown>[];
  return readings.map(row => fields.map(field => `${field} ${row[field]}`).join(", ")).join(" · ");
}

async function recordInspection(args: Record<string, unknown>) {
  document.querySelector("#receipt")!.textContent = JSON.stringify(args);
  if (mode.has("sparseResult")) return new Array<string>(2);
  return { receipt: mode.has("badResult") ? 42 : "inspection-42" };
}

function report(error: unknown) {
  const alert = document.querySelector("[role=alert]")!;
  alert.textContent = error instanceof MountError ? `${error.code} ${error.path}` : String(error);
}

// A deterministic provider keeps the fixture independent of a model and still
// exercises the Generator entry point used by hosts.
const proposal = structuredClone(input);
if (mode.has("dataFields")) {
  delete proposal.root.props!.fields;
  proposal.root.bind!.fields = "data.fields";
}
if (mode.has("badField")) proposal.root.props!.fields = ["speed"];
if (mode.has("badEvent")) proposal.root.on!.approve!.action = "maintenance.discardInspection";
if (mode.has("badArgument")) proposal.root.on!.approve!.args!.equipment!.from = "data.readings";
if (repeated) {
  const template = proposal.root;
  template.bind!.readings = "item.readings";
  template.on!.approve!.args!.equipment!.from = "item.equipment";
  proposal.root = {
    type: "InspectionList",
    repeat: { from: "data.inspections", key: "equipment", state: proposal.state, template },
  };
}
const aliased = mode.has("aliasEdit");
const edit = mode.has("edit") || aliased;
const draft = { note: "", fields: ["pressure"] };
const initialState = aliased ? { draft, projection: draft } : undefined;
if (edit) {
  const card = proposal.root;
  delete card.props;
  card.bind!.fields = aliased ? "state.projection.fields" : "state.draft.fields";
  proposal.state = { ...proposal.state, draft, projection: structuredClone(draft) };
  proposal.root = {
    type: "InspectionList",
    children: [
      { type: "InspectionEditor", bind: { note: "state.draft.note", fields: "state.draft.fields" } },
      card,
      { type: "InspectionCard", props: { fields: ["pressure"] }, bind: { readings: "data.readings" } },
    ],
  };
}
const result = await createGenerator(async () => proposal)({ prompt: "Review the inspection", schemaVersion: "1.2", catalog, dataShape });
document.querySelector("#generator")!.textContent = result.ok ? result.spec.catalogVersion! : result.message;
const spec = result.ok ? result.spec : { ...proposal, catalogVersion: catalog.version };
const target = document.querySelector("#view")!;
const actions = {
  "maintenance.recordInspection": recordInspection,
  "maintenance.discardInspection": () => { throw new Error("Should not dispatch"); },
};

function patchedData() {
  if (mode.has("dataFields")) return { ...inspectionData, fields: ["speed"] };
  if (repeated) return { inspections: [inspection("pump-42", 21), { equipment: "pump-43", readings: [{ temperature: 24 }] }] };
  return mode.has("badPatch") ? { equipment: "pump-42", readings: [{ temperature: 24 }] }
    : { equipment: "pump-43", readings: [{ pressure: 19, temperature: 24 }] };
}

if (mode.has("react")) {
  const components = {
    InspectionList: { render: ({ children }: ReactComponentContext) => <div>{children}</div> },
    InspectionCard: { render: renderCard },
    InspectionEditor: { render: renderEditor },
  };
  const root = createRoot(target, { onUncaughtError: report });
  const render = (values: Record<string, unknown>) => root.render(<UnfolView
    spec={spec} catalog={catalog} components={components} actions={actions} data={values} initialState={initialState}
    onInvalidSpec={report} onError={report}
  />);
  render(data);
  document.querySelector("#patch")!.addEventListener("click", () => render(patchedData()));
} else {
  const components = {
    InspectionList: { mount: () => ({ element: document.createElement("div") }) },
    InspectionEditor: { mount: mountEditor },
    InspectionCard: {
      mount({ props, emit }: MountContext) {
        const element = document.createElement("section");
        const readings = document.createElement("p");
        readings.setAttribute("aria-label", "Inspection readings");
        const status = document.createElement("p");
        status.setAttribute("role", "status");
        const button = document.createElement("button");
        button.textContent = "Approve inspection";
        button.onclick = () => emit("approve");
        const update = (values: Record<string, unknown>) => {
          readings.textContent = summarize(values);
          status.textContent = String(values.status);
        };
        update(props);
        element.append(readings, status, button);
        return { element, update };
      },
    },
  };
  try {
    const view = createUnfol({ catalog, components, actions }, { onError: report }).mount(target, spec, { data, state: initialState });
    document.querySelector("#patch")!.addEventListener("click", () => {
      try { view.updateData(patchedData()); } catch (error) { report(error); }
    });
  } catch (error) { report(error); }
}

function renderCard({ props, emit }: ReactComponentContext) {
  return <section>
    <p aria-label="Inspection readings">{summarize(props)}</p>
    <p role="status">{String(props.status)}</p>
    <button onClick={() => emit("approve")}>Approve inspection</button>
  </section>;
}

function writeFields(writeBinding: MountContext["writeBinding"], field: string) {
  try {
    writeBinding("fields", [field]);
  } catch (error) {
    report(error);
  }
}

function mountEditor({ props, writeBinding }: MountContext) {
  const element = document.createElement("div");
  const note = document.createElement("input");
  note.setAttribute("aria-label", "Inspection note");
  const accepted = document.createElement("output");
  accepted.setAttribute("aria-label", "Accepted inspection note");
  const update = (values: Record<string, unknown>) => {
    accepted.textContent = note.value = String(values.note);
  };
  update(props);
  note.oninput = () => writeBinding("note", note.value);
  for (const field of ["speed", "temperature"]) {
    const button = document.createElement("button");
    button.textContent = `Show ${field}`;
    button.onclick = () => writeFields(writeBinding, field);
    element.append(button);
  }
  element.append(note, accepted);
  return { element, update };
}

function renderEditor({ props, writeBinding }: ReactComponentContext) {
  return <div>
    {["speed", "temperature"].map(field =>
      <button key={field} onClick={() => writeFields(writeBinding, field)}>Show {field}</button>)}
    <input aria-label="Inspection note" value={String(props.note)}
      onChange={event => writeBinding("note", event.currentTarget.value)} />
    <output aria-label="Accepted inspection note">{String(props.note)}</output>
  </div>;
}
