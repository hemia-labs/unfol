import { validateSpec, type UINode, type UISpec } from "./index";

type Placement = { parentId: string; beforeId?: string };
export type ViewChange =
  | ({ op: "move"; id: string } & Placement)
  | ({ op: "add"; node: UINode } & Placement)
  | { op: "remove"; id: string }
  | { op: "replace"; id: string; node: UINode };

export type ViewEdit = {
  baseRevision: number;
  operations: readonly ViewChange[];
  queries?: UISpec["queries"];
  state?: UISpec["state"];
};
export type EditDiagnostic = {
  code: "STALE_REVISION" | "INVALID_EDIT" | "REJECTED_SPEC";
  message: string;
  operation?: number;
  nodeId?: string;
  path?: string;
};
export type EditResult =
  | { ok: true; revision: number; spec: UISpec }
  | { ok: false; diagnostic: EditDiagnostic };

type Location = { node: UINode; parent?: Location; inRepeat: boolean };

function indexNodes(root: UINode, requireIds = false) {
  const nodes = new Map<string, Location>();
  function visit(node: UINode, parent?: Location, inRepeat = false) {
    const location = { node, parent, inRepeat };
    if (node.id) {
      if (nodes.has(node.id)) throw new Error(`Duplicate block ID "${node.id}".`);
      nodes.set(node.id, location);
    } else if (requireIds) throw new Error(`A generated "${node.type}" block needs an ID.`);
    for (const child of node.children ?? []) visit(child, location, inRepeat);
    if (node.repeat) visit(node.repeat.template, location, true);
  }
  visit(root);
  return nodes;
}

/** Check that a generated 1.2 view can be addressed with localized edits. */
export function assertEditableIds(spec: UISpec): void {
  if (!spec.id) throw new Error("An editable view needs a view ID.");
  indexNodes(spec.root, true);
}

function readSpec(input: unknown) {
  const result = validateSpec(input);
  if (!result.ok) throw new Error([result.diagnostic.path, result.diagnostic.message].filter(Boolean).join(": "));
  return result.spec;
}

function changeSpec(spec: UISpec, nodes: Map<string, Location>, change: ViewChange) {
  if (!change || !["move", "add", "replace", "remove"].includes(change.op)) throw new Error("Unknown edit operation.");
  function locate(id: string) {
    const location = nodes.get(id);
    if (!location || location.inRepeat) throw new Error(`Unknown editable block "${id}".`);
    return location;
  }
  function newNode(node: unknown) {
    return structuredClone(readSpec({ schemaVersion: "1.2", root: node }).root);
  }
  if (change.op === "remove") {
    const { node, parent } = locate(change.id);
    if (!parent) throw new Error("The root block cannot be removed.");
    parent.node.children!.splice(parent.node.children!.indexOf(node), 1);
    return;
  }
  if (change.op === "replace") {
    const { node, parent } = locate(change.id);
    const replacement = newNode(change.node);
    if (replacement.id && replacement.id !== change.id) throw new Error("A replacement must keep the block ID.");
    replacement.id = change.id;
    indexNodes(replacement, true);
    if (parent) parent.node.children!.splice(parent.node.children!.indexOf(node), 1, replacement);
    else spec.root = replacement;
    return;
  }
  const destination = locate(change.parentId);
  const before = change.beforeId === undefined ? undefined : locate(change.beforeId).node;
  if (before && !destination.node.children?.includes(before)) throw new Error("The anchor is not a child of the destination.");
  let node: UINode;
  if (change.op === "add") {
    node = newNode(change.node);
    if (!node.id) throw new Error("A new block needs an ID.");
    indexNodes(node, true);
  } else {
    const source = locate(change.id);
    if (!source.parent) throw new Error("The root block cannot be moved.");
    for (let ancestor: Location | undefined = destination; ancestor; ancestor = ancestor.parent) {
      if (ancestor.node === source.node) throw new Error("A block cannot be moved into itself or its descendants.");
    }
    node = source.node;
    if (node === before) return;
    const siblings = source.parent.node.children!;
    siblings.splice(siblings.indexOf(node), 1);
  }
  const children = destination.node.children ??= [];
  children.splice(before ? children.indexOf(before) : children.length, 0, node);
}

/** The host commits synchronously through its usual validation and rendering path. Throw to reject a revision. */
export function createViewEditor(initial: unknown, commit: (spec: UISpec) => void) {
  let spec = structuredClone(readSpec(initial));
  if (spec.schemaVersion !== "1.2" || !spec.id) throw new Error("Editing requires schema 1.2 and a view ID.");
  indexNodes(spec.root);
  let revision = 0;
  let pending = false;
  const history: UISpec[] = [];
  let lastRejection: EditDiagnostic | undefined;

  function reject(diagnostic: EditDiagnostic): EditResult {
    lastRejection = diagnostic;
    return { ok: false, diagnostic: { ...diagnostic } };
  }
  function check(base: number) {
    if (pending || base !== revision) return reject({
      code: "STALE_REVISION", message: `Expected revision ${revision}; received ${base}.`,
    });
  }
  function publish(next: UISpec, undo: boolean): EditResult {
    pending = true;
    try {
      commit(structuredClone(next));
      if (undo) history.pop();
      else history.push(spec);
      spec = next;
      lastRejection = undefined;
      return { ok: true, revision: ++revision, spec: structuredClone(spec) };
    } catch (error) {
      const path = error instanceof Error && "path" in error && typeof error.path === "string" ? error.path : undefined;
      return reject({ code: "REJECTED_SPEC", message: errorMessage(error), ...(path && { path }) });
    } finally {
      pending = false;
    }
  }

  return {
    get revision() { return revision; },
    get spec() { return structuredClone(spec); },
    get canUndo() { return history.length > 0; },
    get lastRejection() { return lastRejection && { ...lastRejection }; },
    apply(edit: ViewEdit): EditResult {
      const stale = check(edit?.baseRevision);
      if (stale) return stale;
      if (!Array.isArray(edit.operations) || (!edit.operations.length && edit.queries === undefined && edit.state === undefined)) {
        return reject({ code: "INVALID_EDIT", message: "An edit needs an operation, queries, or state." });
      }
      const next = structuredClone(spec);
      if (edit.queries !== undefined) next.queries = edit.queries;
      if (edit.state !== undefined) next.state = edit.state;
      let nodes = indexNodes(next.root);
      for (const [operation, change] of edit.operations.entries()) {
        try {
          changeSpec(next, nodes, change);
          nodes = indexNodes(next.root);
        } catch (error) {
          const nodeId = change?.op === "add" ? change.node?.id : change?.id;
          return reject({ code: "INVALID_EDIT", message: errorMessage(error), operation, nodeId });
        }
      }
      try { return publish(structuredClone(readSpec(next)), false); }
      catch (error) { return reject({ code: "INVALID_EDIT", message: errorMessage(error) }); }
    },
    undo(baseRevision: number): EditResult {
      const stale = check(baseRevision);
      if (stale) return stale;
      const previous = history.at(-1);
      if (!previous) return reject({ code: "INVALID_EDIT", message: "There is no edit to undo." });
      return publish(previous, true);
    },
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The view edit failed.";
}
