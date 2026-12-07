import { openSavedTool, type Catalog } from "@unfol/generator";
import { createUnfol, MountError, type MountContext, type UISpec } from "@unfol/runtime";
import { UnfolView, type ReactComponentContext } from "@unfol/react";
import { createRoot } from "react-dom/client";

const mode = new URLSearchParams(location.search);
const catalog: Catalog = {
  version: "maintenance/2",
  compatibleVersions: ["maintenance/1"],
  components: {
    Panel: { acceptsChildren: true },
    NoteEditor: { props: { note: { type: "string", editable: true } } },
    Inspector: {
      props: { revision: { type: "string" } },
      events: ["save"],
      eventActions: { save: ["maintenance.saveInspection"] },
    },
  },
  actions: {
    "maintenance.saveInspection": {
      description: "Save an inspection.",
      args: { note: { type: "string" } },
    },
  },
};

const current: UISpec = {
  schemaVersion: "1.2",
  id: "saved-inspection",
  catalogVersion: "maintenance/3",
  root: { type: "Panel" },
};
const previous: UISpec = {
  schemaVersion: "1.2",
  id: "saved-inspection",
  catalogVersion: "maintenance/2",
  root: { type: "MissingInspector" },
};
const archived: UISpec = {
  schemaVersion: "1.1",
  state: { note: "draft from v1" },
  root: {
    type: "Panel",
    children: [
      { type: "NoteEditor", bind: { note: "state.note" } },
      {
        type: "Inspector",
        props: { revision: "1" },
        on: { save: {
          action: "maintenance.recordInspection",
          args: { note: { from: "state.note" } },
        } },
      },
    ],
  },
};

const result = openSavedTool([current, previous, archived], {
  catalog,
  dataShape: {},
  migrations: [{
    from: "1.1",
    to: "1.2",
    migrate(spec) {
      const next = structuredClone(spec);
      next.schemaVersion = "1.2";
      next.id = "saved-inspection";
      next.catalogVersion = "maintenance/1";
      next.root.children![1]!.on!.save!.action = "maintenance.saveInspection";
      return next;
    },
  }],
});
const opened = document.querySelector<HTMLOutputElement>("#opened")!;
if (!result.ok) {
  opened.textContent = result.message;
  throw new Error(result.message);
}
opened.textContent = `${result.version}:${result.recovered ? "recovered" : "current"}:${result.applied.join(",") || "none"}`;

let spec = result.spec;
let calls = 0;
const receipt = document.querySelector<HTMLOutputElement>("#receipt")!;
const callCount = document.querySelector<HTMLOutputElement>("#calls")!;
const alert = document.querySelector<HTMLElement>("[role=alert]")!;

function report(error: unknown) {
  alert.textContent = error instanceof MountError ? `${error.code} ${error.path}` : String(error);
}

const actions = {
  "maintenance.saveInspection"(args: Record<string, unknown>) {
    calls += 1;
    callCount.textContent = String(calls);
    receipt.textContent = String(args.note ?? "");
  },
};

function revised(from: UISpec, revision: string): UISpec {
  const next = structuredClone(from);
  next.root.children![1]!.props = { revision };
  return next;
}

function broken(from: UISpec): UISpec {
  const next = structuredClone(from);
  next.root.children![1]!.on = { save: {
    action: "maintenance.missing",
    args: { note: { from: "state.note" } },
  } };
  return next;
}

function mountDom() {
  const components = {
    Panel: { mount: () => ({ element: document.createElement("section") }) },
    NoteEditor: { mount({ props, writeBinding }: MountContext) {
      const input = document.createElement("input");
      input.setAttribute("aria-label", "Inspection note");
      input.value = String(props.note);
      input.oninput = () => writeBinding("note", input.value);
      return { element: input, update(values: Record<string, unknown>) { input.value = String(values.note); } };
    } },
    Inspector: { mount({ props, emit }: MountContext) {
      const element = document.createElement("section");
      const revision = document.createElement("p");
      revision.setAttribute("aria-label", "Revision");
      const button = document.createElement("button");
      button.textContent = "Save inspection";
      button.onclick = () => emit("save");
      const update = (values: Record<string, unknown>) => { revision.textContent = `Revision ${String(values.revision)}`; };
      update(props);
      element.append(revision, button);
      return { element, update };
    } },
  };
  const view = createUnfol({ catalog, components, actions }, { onError: report }).mount("#view", spec);

  function apply(next: UISpec) {
    try {
      view.updateSpec(next);
      spec = next;
      alert.textContent = "";
    } catch (error) {
      report(error);
    }
  }
  document.querySelector("#revise")!.addEventListener("click", () => apply(revised(spec, "2")));
  document.querySelector("#break")!.addEventListener("click", () => apply(broken(spec)));
}

function mountReact() {
  const components = {
    Panel: { render: ({ children }: ReactComponentContext) => <section>{children}</section> },
    NoteEditor: { render: ({ props, writeBinding }: ReactComponentContext) =>
      <input aria-label="Inspection note" value={String(props.note)}
        onChange={event => writeBinding("note", event.currentTarget.value)} /> },
    Inspector: { render: ({ props, emit }: ReactComponentContext) =>
      <section>
        <p aria-label="Revision">Revision {String(props.revision)}</p>
        <button onClick={() => emit("save")}>Save inspection</button>
      </section> },
  };
  const root = createRoot(document.querySelector("#view")!);
  let accepted = spec;
  let rendered = accepted;
  const render = () => root.render(<UnfolView spec={rendered} catalog={catalog} components={components} actions={actions}
    onInvalidSpec={report} onError={report} />);
  render();

  function apply(next: UISpec, accept: boolean) {
    alert.textContent = "";
    rendered = next;
    if (accept) accepted = next;
    render();
  }
  document.querySelector("#revise")!.addEventListener("click", () => apply(revised(accepted, "2"), true));
  document.querySelector("#break")!.addEventListener("click", () => apply(broken(accepted), false));
}

if (mode.has("react")) mountReact();
else mountDom();
