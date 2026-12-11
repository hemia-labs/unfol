import { bindingPath, fieldValue } from "./bindings";
import { catalogEntry, matchesShape, type Shape } from "./catalog";
import {
  describeCollectionQuery, type CollectionCatalog, type CollectionQuery, type CollectionQueryExecutor,
  type QueryOperand, type ResolvedCollectionQuery,
} from "./collection-query";
import { snapshotState } from "./snapshot";
import type { Scalar, UISpec, ViewQuery } from "./index";

type Values = Record<string, unknown>;

export type QueryContract = {
  description: string;
  args: Record<string, Shape>;
  /** The result becomes available at data.<output>. Each query owns a distinct top-level key. */
  output: string;
  result: Shape;
};

export type ViewQueryContract = QueryContract & { initial: unknown };
export type ViewQueryCatalog = Record<string, ViewQueryContract>;
export type ViewQueryHandlers = Record<string, (args: Values, context: { signal: AbortSignal }) => unknown>;
export type ViewQueries = {
  withData(hostData: Values): Values;
  checkData(patch: Values): void;
  update(state: Values, publish: (patch: Values) => void): void;
  close(): void;
};

export function declaredValue(value: unknown, shape: Shape): unknown {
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

const statusShape: Shape = { type: "string", values: ["loading", "ready", "empty", "error"] };

function queryInput(name: string, operand: QueryOperand | undefined, shape: Shape, state: Values, path: string) {
  const route = typeof operand === "object" ? bindingPath(operand.from) : undefined;
  if (typeof operand === "object" && route?.kind !== "state") throw new Error(`${path}: expected a state binding.`);
  const read = route ? (values: Values) => fieldValue(catalogEntry(values, route.key), route.fields) : () => operand;
  if (!matchesShape(read(state), shape)) throw new Error(`${path}: missing or incompatible argument.`);
  return { name, read };
}

// Resolve and validate the same declarations during generation, reopening and mounting.
export function planViewQueries(spec: UISpec, catalog: ViewQueryCatalog | undefined, state: Values, data: Values, collections?: CollectionCatalog) {
  const fields: Record<string, Shape> = Object.create(null);
  const plans = (spec.queries ?? []).map((query, index) => {
    const path = `queries[${index}]`;
    const plan = "collection" in query
      ? planCollection(query, collections, state, path)
      : planRegistered(query, catalog, state, path);
    const { output, result, initial } = plan.contract;
    const status = output + "Status";
    if (!output || output.includes(".") || output === "__proto__" ||
        [output, status].some(key => Object.hasOwn(data, key) || Object.hasOwn(fields, key))) {
      throw new Error(`${path}: query "${plan.query}" needs a unique data output.`);
    }
    if (!matchesShape(initial, result)) throw new Error(`${path}: invalid initial value for "${output}".`);
    fields[output] = result;
    fields[status] = statusShape;
    return { ...plan, status };
  });
  return { fields, plans };
}

function planRegistered({ query, args = {} }: Exclude<ViewQuery, CollectionQuery>, catalog: ViewQueryCatalog | undefined, state: Values, path: string) {
  const contract = catalogEntry(catalog, query);
  if (!contract) throw new Error(`${path}.query: unknown query "${query}".`);
  if (Object.keys(args).length !== Object.keys(contract.args).length) throw new Error(`${path}.args: expected arguments for "${query}".`);
  const inputs = Object.entries(contract.args).map(([name, shape]) =>
    queryInput(name, catalogEntry(args, name), shape, state, `${path}.args.${name}`));
  return { query, contract, inputs, collection: undefined };
}

function planCollection(query: CollectionQuery, collections: CollectionCatalog | undefined, state: Values, path: string) {
  const { result, filters } = describeCollectionQuery(query, collections, path);
  const inputs = filters.map(({ value, shape, location }, index) => queryInput(String(index), value, shape, state, location));
  const args = Object.fromEntries(filters.map(({ shape }, index) => [String(index), shape]));
  const contract: ViewQueryContract = { output: query.name, description: query.collection, initial: [], result, args };
  return { query: query.name, contract, inputs, collection: query };
}

export type ViewQueryFactory = (spec: UISpec, catalog: ViewQueryCatalog | undefined, state: Values, data: Values, collections?: CollectionCatalog) => ViewQueries;

export function createQueryHost(handlers: ViewQueryHandlers, executeCollection?: CollectionQueryExecutor): ViewQueryFactory {
  return (spec, catalog, state, data, collections) => {
    const { plans } = planViewQueries(spec, catalog, state, data, collections);
    const values: Values = Object.create(null);
    const jobs = plans.map(({ query: name, contract, inputs, status, collection }) => {
      const { output, initial, result } = contract;
      const run: ViewQueryHandlers[string] | undefined = collection
        ? executeCollection && ((args, context) => {
          const { filters, ...query } = collection;
          const resolved: ResolvedCollectionQuery = {
            ...structuredClone(query),
            filters: filters?.map(({ field, op }, index) => ({ field, op, value: args[index] as Scalar })),
          };
          return executeCollection(resolved, context);
        })
        : catalogEntry(handlers, name);
      if (typeof run !== "function") throw new Error(`No registered handler for query "${name}".`);
      const argumentShape: Shape = { type: "object", properties: contract.args };
      const reset = declaredValue(snapshotState(initial), result);
      Object.assign(values, { [output]: reset, [status]: "loading" });
      let active: AbortController | undefined;
      let previous: string | undefined;
      return {
        update(state: Values, publish: (patch: Values) => void) {
          const args = Object.fromEntries(inputs.map(({ name, read }) => [name, read(state)]));
          // Filter arguments are JSON. Compare their values even for an in-place nested edit.
          let key: string | undefined;
          try {
            if (matchesShape(args, argumentShape)) key = JSON.stringify(declaredValue(args, argumentShape));
          } catch { /* A non-serializable filter produces an error state. */ }
          if (active && key === previous) return;
          const prior = active;
          previous = key;
          const request = active = new AbortController();
          prior?.abort();
          if (active !== request) return;
          const commit = (value: unknown, phase: string) => {
            if (active !== request) return;
            const patch = { [output]: value, [status]: phase };
            Object.assign(values, patch);
            publish(patch);
          };
          if (key === undefined) { commit(reset, "error"); return; }
          if (values[status] !== "loading") commit(reset, "loading");
          const load = async (input: Values) => {
            try {
              if (!matchesShape(input, argumentShape)) throw new Error("Invalid query arguments.");
              const returned = await run(input, { signal: request.signal });
              if (active !== request) return;
              const copy = snapshotState(returned);
              if (!matchesShape(copy, result)) throw new Error("Invalid query result.");
              const value = declaredValue(copy, result);
              commit(value, Array.isArray(value) && !value.length ? "empty" : "ready");
            } catch {
              commit(reset, "error");
            }
          };
          void load(JSON.parse(key));
        },
        close() {
          const prior = active;
          active = undefined;
          prior?.abort();
        },
      };
    });
    let revision = 0;
    function checkData(patch: Values) {
      if (Object.keys(patch).some(key => Object.hasOwn(values, key))) throw new Error("Query outputs are read-only.");
    }
    return {
      withData(hostData) {
        checkData(hostData);
        return Object.assign(Object.create(null), hostData, values);
      },
      checkData,
      update(state, publish) {
        const current = ++revision;
        for (const job of jobs) {
          // A synchronous host callback can replace the view or change its filters.
          if (revision !== current) break;
          job.update(state, publish);
        }
      },
      close() {
        revision++;
        for (const job of jobs) job.close();
      },
    };
  };
}
