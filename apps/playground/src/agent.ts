import {
  createGenerator, createViewEditor, inspectView, type QuerySource, type ViewChange, type ViewEdit,
} from "@unfol/generator";
import { createUnfol, type View } from "@unfol/runtime";
import { createStarterComponents } from "@unfol/runtime/starter";
import { catalog, dataCatalog, queries, salesMetric, salesSpec, summarizeSales } from "./agent-sales";

const form = document.querySelector<HTMLFormElement>("#agent-form")!;
const prompt = document.querySelector<HTMLInputElement>("#prompt")!;
const send = document.querySelector<HTMLButtonElement>("#send")!;
const status = document.querySelector<HTMLParagraphElement>("#agent-status")!;
const preview = document.querySelector<HTMLDivElement>("#preview")!;
const inspector = document.querySelector<HTMLElement>("#inspector")!;
const undo = document.querySelector<HTMLButtonElement>("#undo")!;
const rejection = document.querySelector<HTMLParagraphElement>("#rejection")!;
const blockList = document.querySelector<HTMLUListElement>("#block-list")!;
const bindingList = document.querySelector<HTMLDListElement>("#binding-list")!;
const destination = document.querySelector<HTMLSelectElement>("#destination")!;
const moveControls = document.querySelector<HTMLElement>("#move-controls")!;

const runtime = createUnfol({
  catalog, components: createStarterComponents(),
  actions: { "sales.filter": ({ branch }, view) => view.updateData({ sales: summarizeSales(String(branch)) }) },
});
let previewView: View | undefined;
let editor: ReturnType<typeof createViewEditor> | undefined;
let sources: readonly QuerySource[] = [];
let selected = "chart";
let dragged: { id: string; baseRevision: number } | undefined;

// A provider fixture keeps the progressive example usable without API credentials.
const generate = createGenerator(async function* (request, _repair, context) {
  if (!/sales|ventas/i.test(request.prompt)) {
    yield { ok: false, code: "MISSING_CAPABILITY", message: "The demo agent has access to monthly sales by branch." };
    return;
  }
  const { binding } = await context!.runQuery("sales.monthlyByBranch", { branch: "All branches" });
  yield salesSpec(binding, false);
  await new Promise(resolve => setTimeout(resolve, 500));
  yield salesSpec(binding, true);
}, {
  queries,
  onPreview({ spec, data }) {
    preview.hidden = false;
    if (previewView) previewView.updateSpec(spec);
    else previewView = runtime.mount(preview, spec, { data });
    document.querySelector<HTMLElement>("#empty-view")!.hidden = true;
    status.textContent = "Preparing the rest of the view…";
  },
});

function renderInspector() {
  if (!editor) return;
  const spec = editor.spec;
  const blocks = inspectView(spec, sources);
  if (!blocks.some(block => block.id === selected)) selected = spec.root.id!;
  inspector.hidden = false;
  undo.disabled = !editor.canUndo;
  document.querySelector("#revision")!.textContent = `Revision ${editor.revision}`;
  const diagnostic = editor.lastRejection;
  rejection.hidden = !diagnostic;
  rejection.textContent = diagnostic ? [diagnostic.code, diagnostic.path ?? diagnostic.nodeId, diagnostic.message].filter(Boolean).join(" · ") : "";

  blockList.replaceChildren(...blocks.map(block => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `${block.id ?? block.path} · ${block.type}`;
    button.setAttribute("aria-pressed", String(selected === block.id));
    button.draggable = block.id !== spec.root.id;
    button.addEventListener("click", () => {
      selected = block.id!;
      renderInspector();
      blockList.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
    });
    button.addEventListener("dragstart", event => {
      dragged = { id: block.id!, baseRevision: editor!.revision };
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", block.id!);
      }
    });
    button.addEventListener("dragend", () => { dragged = undefined; });
    if (block.type === "Section") {
      button.addEventListener("dragover", event => {
        if (dragged) event.preventDefault();
      });
      button.addEventListener("drop", event => {
        event.preventDefault();
        if (!dragged) return;
        selected = dragged.id;
        applyEdit({ baseRevision: dragged.baseRevision, operations: [{ op: "move", id: selected, parentId: block.id! }] });
        dragged = undefined;
      });
    }
    item.append(button);
    return item;
  }));
  bindingList.replaceChildren();
  const links = blocks.find(block => block.id === selected)?.links ?? [];
  for (const { route, target, query } of links) {
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = target;
    description.textContent = query ? `${route} ← ${query}` : route;
    bindingList.append(term, description);
  }
  if (!links.length) {
    const term = document.createElement("dt");
    term.textContent = "No bindings";
    bindingList.append(term);
  }
  const currentDestination = destination.value;
  const sections = (spec.root.children ?? []).filter(block => block.type === "Section" && block.id !== selected);
  destination.replaceChildren(...sections.map(block => new Option(String(block.props?.title), block.id)));
  if (sections.some(block => block.id === currentDestination)) destination.value = currentDestination;
  moveControls.hidden = selected === spec.root.id || sections.length === 0;
}

function applyEdit(edit: ViewEdit) {
  const result = editor!.apply(edit);
  if (result.ok) status.textContent = `View updated · revision ${result.revision}.`;
  renderInspector();
}

function suggestEdit(text: string): ViewChange | undefined {
  if (/^move notes? to analysis[.!]?$/i.test(text)) return { op: "move", id: "note", parentId: "analysis" };
  if (/^move notes? to review notes[.!]?$/i.test(text)) return { op: "move", id: "note", parentId: "notes" };
  if (/^add (?:a )?metric to analysis[.!]?$/i.test(text)) return { op: "add", parentId: "analysis", beforeId: "chart", node: salesMetric() };
  const rename = /^rename notes? to (.+)$/i.exec(text)?.[1]?.trim();
  if (rename) return { op: "replace", id: "note", node: { type: "TextField", props: { label: rename }, bind: { value: "state.note" } } };
}

undo.addEventListener("click", () => {
  const result = editor!.undo(editor!.revision);
  if (result.ok) status.textContent = `Edit undone · revision ${result.revision}.`;
  renderInspector();
});
document.querySelector("#move")!.addEventListener("click", () => {
  applyEdit({ baseRevision: editor!.revision, operations: [{ op: "move", id: selected, parentId: destination.value }] });
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const text = prompt.value.trim();
  if (editor) {
    const operation = suggestEdit(text);
    if (operation) applyEdit({ baseRevision: editor.revision, operations: [operation] });
    else status.textContent = "Try moving, renaming or adding a block using one of the examples.";
    return;
  }
  if (send.disabled) return;
  send.disabled = true;
  status.textContent = "Generating view…";
  try {
    const result = await generate({ prompt: text, schemaVersion: "1.2", catalog, dataShape: {}, dataCatalog });
    if (!result.ok) {
      status.textContent = result.message;
      return;
    }
    const view = runtime.mount("#view", result.spec, { data: result.data });
    editor = createViewEditor(result.spec, next => view.updateSpec(next));
    sources = result.sources ?? [];
    renderInspector();
    send.textContent = "Send edit";
    prompt.value = "";
    prompt.setAttribute("aria-describedby", "prompt-hint");
    document.querySelector<HTMLElement>("#prompt-hint")!.hidden = false;
    status.textContent = "View generated.";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "The view could not be mounted.";
  } finally {
    previewView?.unmount();
    previewView = undefined;
    preview.hidden = true;
    document.querySelector<HTMLElement>("#empty-view")!.hidden = !!editor;
    send.disabled = false;
  }
});
