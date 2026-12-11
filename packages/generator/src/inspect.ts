import { bindingPath, foldCondition, type UINode, type UISpec } from "@unfol/core";
import type { QuerySource } from "./data-catalog";

type Link = { target: string; route: string; query?: string };
type Block = { id?: string; type: string; path: string; links: Link[] };

/** Trace the accepted view without reading or returning live state or query values. */
export function inspectView(spec: UISpec, sources: readonly QuerySource[] = []): Block[] {
  const blocks: Block[] = [];
  const queries = new Map(sources.map(({ output, query }) => [output, query]));
  function visit(node: UINode, path: string, row?: { query?: string }) {
    const links: Link[] = [];
    function add(target: string, route: string) {
      const source = bindingPath(route, !!row);
      // Both data and item refer to the current record inside repeat.
      const query = route === "item" && row ? row.query : source?.kind === "data" ? row ? row.query : queries.get(source.key) : undefined;
      links.push({ target, route, ...(query && { query }) });
      return query;
    }
    blocks.push({ id: node.id, type: node.type, path, links });
    for (const [prop, route] of Object.entries(node.bind ?? {})) add(prop, route);
    for (const [prop, condition] of Object.entries(node.conditions ?? {})) {
      foldCondition(condition, term => { add(`conditions.${prop}`, term.from); }, () => {});
    }
    for (const [event, action] of Object.entries(node.on ?? {})) {
      for (const [destination, operand] of Object.entries(action.patch?.set ?? {})) {
        if (typeof operand === "object") add(`on.${event}.patch.set.${destination}`, operand.from);
      }
      for (const [arg, source] of Object.entries(action.args ?? {})) add(`on.${event}.${arg}`, source.from);
    }
    node.children?.forEach((child, index) => visit(child, `${path}.children[${index}]`, row));
    if (node.repeat) {
      const query = add("repeat", node.repeat.from);
      visit(node.repeat.template, `${path}.repeat.template`, { query });
    }
  }
  visit(spec.root, "root");
  return blocks;
}
