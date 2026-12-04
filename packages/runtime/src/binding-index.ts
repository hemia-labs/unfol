import type { BindingPath } from "@unfol/core";

type Branch<T> = { uses: Set<T>; children: Map<string, Branch<T>> };

function branch<T>(): Branch<T> {
  return { uses: new Set(), children: new Map() };
}

/** A field change affects bindings on its ancestors, itself and its descendants. */
export class BindingIndex<T> {
  private root = branch<T>();

  add(source: BindingPath, use: T): void {
    let node = this.root;
    for (const field of [source.key, ...source.fields]) {
      let child = node.children.get(field);
      if (!child) node.children.set(field, child = branch());
      node = child;
    }
    node.uses.add(use);
  }

  delete(source: BindingPath, use: T): void {
    const path = [source.key, ...source.fields];
    function remove(parent: Branch<T>, index: number) {
      const key = path[index]!;
      const node = parent.children.get(key);
      if (!node) return;
      if (index + 1 === path.length) node.uses.delete(use);
      else remove(node, index + 1);
      if (!node.children.size && !node.uses.size) parent.children.delete(key);
    }
    remove(this.root, 0);
  }

  visit(key: string, fields: readonly string[], use: (entry: T) => void): void {
    let node = this.root.children.get(key);
    for (const field of fields) {
      if (!node) return;
      node.uses.forEach(use);
      node = node.children.get(field);
    }
    function below(node: Branch<T>) {
      node.uses.forEach(use);
      node.children.forEach(below);
    }
    if (node) below(node);
  }

  clear(): void { this.root.children.clear(); }
}
