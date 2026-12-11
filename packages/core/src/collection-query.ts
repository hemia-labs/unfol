import { catalogEntry, type Shape } from "./catalog";
import type { Scalar } from "./index";

export type QueryOperand = Scalar | { from: string };
type ScalarShape = Extract<Shape, { type: "string" | "number" | "boolean" }>;
type FieldOperation = "filter" | "group" | "sum";
type CollectionOperation = "count" | "sort" | "limit";

export type DataCollection = {
  description: string;
  row: string;
  fields: Record<string, ScalarShape & { operations: readonly FieldOperation[]; unit?: string }>;
  operations: readonly CollectionOperation[];
};
export type CollectionCatalog = Record<string, DataCollection>;

type FilterOperator = "eq" | "ne" | "gt" | "gte" | "lt" | "lte";
type CollectionFilter = { field: string; op: FilterOperator; value: QueryOperand };
export type CollectionQuery = {
  name: string;
  collection: string;
  filters?: CollectionFilter[];
  groupBy?: { field: string; as?: string }[];
  measures?: ({ op: "sum"; field: string; as: string } | { op: "count"; as: string })[];
  orderBy?: { field: string; direction: "asc" | "desc" }[];
  limit?: number;
};

export type ResolvedCollectionQuery = Omit<CollectionQuery, "filters"> & {
  filters?: (Omit<CollectionFilter, "value"> & { value: Scalar })[];
};

export type CollectionQueryExecutor = (query: ResolvedCollectionQuery, context: { signal: AbortSignal }) => unknown;

export function describeCollectionQuery(query: CollectionQuery, catalog: CollectionCatalog | undefined, path: string) {
  const collection = catalogEntry(catalog, query.collection);
  if (!collection) throw new Error(`${path}.collection: unknown collection "${query.collection}".`);
  const { fields, operations } = collection;

  function field(name: string, operation: FieldOperation, location: string) {
    const contract = catalogEntry(fields, name);
    if (!contract) throw new Error(`${location}: unknown field "${name}".`);
    if (operation === "sum" && contract.type !== "number") throw new Error(`${location}: sum requires a numeric field, received "${name}".`);
    if (!contract.operations.includes(operation)) throw new Error(`${location}: "${name}" does not allow ${operation}.`);
    return contract;
  }
  function allow(operation: CollectionOperation, location: string) {
    if (!operations.includes(operation)) throw new Error(`${location}: "${query.collection}" does not allow ${operation}.`);
  }

  const properties: Record<string, Shape> = Object.create(null);
  function project(name: string, shape: Shape, location: string) {
    if (!name.trim() || name.includes(".") || name === "__proto__" || Object.hasOwn(properties, name)) {
      throw new Error(`${location}: expected a unique output field, received "${name}".`);
    }
    properties[name] = shape;
  }

  for (const [index, group] of (query.groupBy ?? []).entries()) {
    const location = `${path}.groupBy[${index}]`;
    project(group.as ?? group.field, field(group.field, "group", `${location}.field`), location);
  }
  for (const [index, measure] of (query.measures ?? []).entries()) {
    const location = `${path}.measures[${index}]`;
    if (measure.op === "count") allow("count", location);
    else field(measure.field, "sum", `${location}.field`);
    project(measure.as, { type: "number" }, `${location}.as`);
  }
  if (!Object.keys(properties).length) throw new Error(`${path}: declare a group or measure.`);
  for (const [index, order] of (query.orderBy ?? []).entries()) {
    const location = `${path}.orderBy[${index}].field`;
    allow("sort", location);
    if (!Object.hasOwn(properties, order.field)) throw new Error(`${location}: unknown output field "${order.field}".`);
  }
  if (query.limit !== undefined) allow("limit", `${path}.limit`);

  const filters = (query.filters ?? []).map(({ field: name, op, value }, index) => {
    const location = `${path}.filters[${index}]`;
    const shape = field(name, "filter", `${location}.field`);
    if (shape.type === "boolean" && op !== "eq" && op !== "ne") {
      throw new Error(`${location}.op: "${name}" only supports eq and ne.`);
    }
    return { value, shape, location: `${location}.value` };
  });
  const result: Shape = { type: "array", items: { type: "object", properties } };
  return { result, filters };
}
