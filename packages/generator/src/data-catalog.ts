import { bindingPath, catalogEntry, fieldValue, isPlainObject, matchesShape, type Shape } from "@unfol/core";

export type QueryContract = {
  description: string;
  args: Record<string, Shape>;
  /** The result becomes available at data.<output>. Each query owns a distinct top-level key. */
  output: string;
  result: Shape;
};

export type DataCatalog = {
  fields?: Record<string, Shape>;
  queries: Record<string, QueryContract>;
};

export type QueryHandlers = Record<string, (args: Record<string, unknown>) => unknown>;
export type QuerySource = { query: string; output: string };
export type QueryResult = { binding: string; value: unknown };

function declaredValue(value: unknown, shape: Shape): unknown {
  if (shape.type === "array" && shape.items) {
    const itemShape = shape.items;
    return (value as unknown[]).map(item => declaredValue(item, itemShape));
  }
  if (shape.type === "object" && (shape.properties || shape.optionalProperties)) {
    const fields = [
      ...Object.entries(shape.properties ?? {}),
      ...Object.entries(shape.optionalProperties ?? {}).filter(([key]) => fieldValue(value, [key]) !== undefined),
    ];
    return Object.fromEntries(fields.map(([key, field]) => [key, declaredValue(fieldValue(value, [key]), field)]));
  }
  return value;
}

export function describeData(fields: Record<string, Shape>, catalog?: DataCatalog) {
  const dataShape = { ...fields, ...catalog?.fields };
  const outputs = new Set(Object.keys(dataShape));
  for (const [name, query] of Object.entries(catalog?.queries ?? {})) {
    const route = bindingPath(`data.${query.output}`);
    if (!route || route.fields.length || outputs.has(query.output) || query.output === "__proto__") {
      throw new Error(`Query "${name}" needs a unique top-level data output.`);
    }
    outputs.add(query.output);
  }
  return dataShape;
}

export function createQuerySession(catalog: DataCatalog, handlers: QueryHandlers, fields: Record<string, Shape>) {
  const dataShape = describeData(fields, catalog);
  const results = new Map<string, { query: string; value: unknown; shape: Shape }>();
  const pending = new Set<string>();
  let closed = false;
  for (const name of Object.keys(catalog.queries)) {
    if (typeof catalogEntry(handlers, name) !== "function") throw new Error(`Query "${name}" has no registered handler.`);
  }

  return {
    async runQuery(name: string, args: Record<string, unknown>): Promise<QueryResult> {
      const query = catalogEntry(catalog.queries, name);
      const handler = catalogEntry(handlers, name);
      if (closed || !query || !handler) throw new Error(`Query "${name}" is unavailable.`);
      if (!args || typeof args !== "object" || !isPlainObject(args) ||
          Object.keys(args).length !== Object.keys(query.args).length ||
          !matchesShape(args, { type: "object", properties: query.args })) {
        throw new Error(`Invalid arguments for query "${name}".`);
      }
      if (pending.has(name)) throw new Error(`Query "${name}" is already running.`);
      pending.add(name);
      try {
        const returned = structuredClone(await handler(structuredClone(args)));
        if (!matchesShape(returned, query.result)) throw new Error(`Invalid result from query "${name}".`);
        if (closed) throw new Error("The generation has ended.");
        const value = declaredValue(returned, query.result);
        results.set(query.output, { query: name, value, shape: query.result });
        return { binding: `data.${query.output}`, value: structuredClone(value) };
      } finally {
        pending.delete(name);
      }
    },
    snapshot() {
      return {
        dataShape: { ...dataShape, ...Object.fromEntries([...results].map(([key, entry]) => [key, entry.shape])) },
        data: structuredClone(Object.fromEntries([...results].map(([key, entry]) => [key, entry.value]))),
        sources: [...results].map(([output, { query }]): QuerySource => ({ output, query })),
      };
    },
    close() { closed = true; },
  };
}
