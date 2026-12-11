import {
  createGenerator, createViewEditor, inspectView, prepareViewEdit, validateSavedView, type Catalog, type DataCatalog, type QueryHandlers,
  type QuerySource, type ViewEdit,
} from "@unfol/generator";
import type { createUnfol, UINode, View } from "@unfol/runtime";

function staticTree(node: UINode): UINode[] {
  return [node, ...(node.children ?? []).flatMap(staticTree)];
}

type WorkspaceHost = {
  catalog: Catalog;
  dataCatalog?: DataCatalog;
  queries?: QueryHandlers;
  runtime: ReturnType<typeof createUnfol>;
  complete: Parameters<typeof createGenerator>[0];
  suggestEdit(contract: ReturnType<typeof prepareViewEdit>): Promise<ViewEdit>;
};

export function startAgentWorkspace({ catalog, dataCatalog, queries, runtime, complete, suggestEdit }: WorkspaceHost) {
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

  let previewView: View | undefined;
  let editor: ReturnType<typeof createViewEditor> | undefined;
  let sources: readonly QuerySource[] = [];
  let selected: string | undefined;
  let dragged: { id: string; baseRevision: number; targets: Set<string> } | undefined;

  const generate = createGenerator(complete, {
    queries,
    onPreview({ spec, data }) {
      preview.hidden = false;
      previewView = runtime.mount(preview, spec, { data });
      document.querySelector<HTMLElement>("#empty-view")!.hidden = true;
      status.textContent = "Preparing the rest of the view…";
    },
  });

  function renderInspector() {
    if (!editor) return;
    const spec = editor.spec;
    const reads = (spec.queries ?? []).map(query => "collection" in query
      ? { query: query.collection, output: query.name }
      : { query: query.query, output: catalog.queries![query.query]!.output });
    const blocks = inspectView(spec, [...sources, ...reads]);
    if (!selected || !blocks.some(block => block.id === selected)) {
      selected = blocks.find(block => block.links.some(link => link.query))?.id ?? spec.root.id!;
    }
    const staticNodes = new Map(staticTree(spec.root).map(node => [node.id!, node]));
    function moveTargets(id: string | undefined) {
      const source = id === undefined ? undefined : staticNodes.get(id);
      if (!source || source === spec.root) return [];
      const subtree = new Set(staticTree(source));
      return [...staticNodes.values()].filter(node => catalog.components[node.type]?.acceptsChildren && !subtree.has(node));
    }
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
      button.draggable = !!block.id && staticNodes.has(block.id) && block.id !== spec.root.id;
      button.addEventListener("click", () => {
        selected = block.id!;
        renderInspector();
        blockList.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
      });
      button.addEventListener("dragstart", event => {
        if (!button.draggable) return;
        const targets = moveTargets(block.id).map(node => node.id!);
        dragged = { id: block.id!, baseRevision: editor!.revision, targets: new Set(targets) };
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", block.id!);
        }
      });
      button.addEventListener("dragend", () => { dragged = undefined; });
      if (staticNodes.has(block.id!) && catalog.components[block.type]?.acceptsChildren) {
        button.addEventListener("dragover", event => {
          if (dragged?.targets.has(block.id!)) event.preventDefault();
        });
        button.addEventListener("drop", event => {
          event.preventDefault();
          if (!dragged?.targets.has(block.id!)) return;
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
    const targets = moveTargets(selected);
    destination.replaceChildren(...targets.map(node => {
      const label = typeof node.props?.title === "string" ? node.props.title : node.id;
      return new Option(label, node.id);
    }));
    if (targets.some(node => node.id === currentDestination)) destination.value = currentDestination;
    moveControls.hidden = targets.length === 0;
  }

  function applyEdit(edit: ViewEdit) {
    const result = editor!.apply(edit);
    status.textContent = result.ok ? `View updated · revision ${result.revision}.` : "Edit rejected.";
    renderInspector();
  }

  undo.addEventListener("click", () => {
    const result = editor!.undo(editor!.revision);
    if (result.ok) status.textContent = `Edit undone · revision ${result.revision}.`;
    renderInspector();
  });
  document.querySelector("#move")!.addEventListener("click", () => {
    if (!selected || !destination.value) return;
    applyEdit({ baseRevision: editor!.revision, operations: [{ op: "move", id: selected, parentId: destination.value }] });
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const text = prompt.value.trim();
    if (send.disabled || !text) return;
    send.disabled = true;
    const request = { prompt: text, schemaVersion: "1.2" as const, catalog, dataShape: {}, dataCatalog };
    status.textContent = editor ? "Preparing edit…" : "Generating view…";
    try {
      if (editor) {
        const baseRevision = editor.revision;
        const contract = prepareViewEdit({ ...request, spec: editor.spec, baseRevision });
        const edit = await suggestEdit(contract);
        if (edit?.baseRevision !== baseRevision) throw new Error("The model returned an edit for a different revision.");
        applyEdit(edit);
        return;
      }
      const result = await generate(request);
      if (!result.ok) {
        status.textContent = result.message;
        return;
      }
      const view = runtime.mount("#view", result.spec, { data: result.data });
      const dataShape = { ...dataCatalog?.fields };
      for (const { query, output } of result.sources ?? []) {
        dataShape[output] = dataCatalog!.queries[query]!.result;
      }
      editor = createViewEditor(result.spec, next => {
        const checked = validateSavedView(next, { catalog, dataShape });
        if (!checked.ok) throw new Error(checked.message);
        view.updateSpec(checked.spec);
      });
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
}
