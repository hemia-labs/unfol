import { catalogEntry } from "./catalog";
import type { ResolvedCollectionQuery } from "./collection-query";
import type { Scalar } from "./index";

function compare(left: Scalar, right: Scalar) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Execute a validated plan against rows already authorized by the host. */
export function executeInMemoryQuery(query: ResolvedCollectionQuery, rows: readonly Readonly<Record<string, Scalar>>[]) {
  const { filters = [], groupBy = [], measures = [], orderBy = [], limit } = query;
  const groups = new Map<string, Record<string, Scalar>>();

  function addGroup(key: string, dimensions: readonly Scalar[]) {
    const row = Object.fromEntries([
      ...groupBy.map(({ field, as }, index) => [as ?? field, dimensions[index]!]),
      ...measures.map(({ as }) => [as, 0]),
    ]);
    groups.set(key, row);
    return row;
  }

  if (!groupBy.length) addGroup("[]", []);
  for (const row of rows) {
    if (!filters.every(({ field, op, value }) => {
      const actual = catalogEntry(row, field);
      if (actual === undefined || typeof actual !== typeof value) throw new Error(`Invalid row field "${field}".`);
      switch (op) {
        case "eq": return actual === value;
        case "ne": return actual !== value;
        case "gt": return actual > value;
        case "gte": return actual >= value;
        case "lt": return actual < value;
        case "lte": return actual <= value;
      }
    })) continue;
    const dimensions = groupBy.map(({ field }) => {
      const value = catalogEntry(row, field);
      if (value === undefined) throw new Error(`Missing row field "${field}".`);
      return value;
    });
    const key = JSON.stringify(dimensions);
    const group = groups.get(key) ?? addGroup(key, dimensions);
    for (const measure of measures) {
      const amount = measure.op === "count" ? 1 : catalogEntry(row, measure.field);
      if (typeof amount !== "number" || !Number.isFinite(amount)) throw new Error(`Invalid value for measure "${measure.as}".`);
      group[measure.as] = (group[measure.as] as number) + amount;
    }
  }

  const result = [...groups.values()];
  if (orderBy.length) {
    result.sort((left, right) => {
      for (const { field, direction } of orderBy) {
        const order = compare(left[field]!, right[field]!);
        if (order) return direction === "asc" ? order : -order;
      }
      return 0;
    });
  }
  return result.slice(0, limit);
}
