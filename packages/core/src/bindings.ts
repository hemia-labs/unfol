import type { StatePatch, UIAction } from "./index";
import { matchesShape, type Shape } from "./catalog";

/** Paths walk named JSON object fields. Arrays are addressed through repeat and its record key. */
export type BindingPath = { kind: "data" | "state"; key: string; fields: string[] };

export function bindingPath(route: string, inRecord = false): BindingPath | undefined {
  const [scope, key, ...fields] = route.split(".");
  const kind = scope === "item" && inRecord ? "data" : scope;
  if ((kind !== "data" && kind !== "state") || !key || fields.some(field => !field) || fields.length > 64) return;
  return { kind, key, fields };
}

export function fieldValue(value: unknown, fields: readonly string[], missing?: unknown): unknown {
  for (const field of fields) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return missing;
    const property = Object.getOwnPropertyDescriptor(value, field);
    if (!property || !("value" in property)) return missing;
    value = property.value;
  }
  return value;
}

export function localStateTarget(handler: UIAction, state: Record<string, unknown> | undefined): BindingPath | undefined {
  const write = handler.setState;
  if (!write || handler.action !== "state.set" || handler.args || handler.status !== undefined) return;
  const target = bindingPath(write.path);
  if (target?.kind !== "state") return;
  const current = fieldValue(state, [target.key, ...target.fields]);
  if (typeof current === typeof write.value) return target;
}

/** Locate an existing editable data property without invoking host getters. */
export function fieldTarget(value: unknown, fields: readonly string[]): { owner: Record<string, unknown>; key: string } {
  const owner = fieldValue(value, fields.slice(0, -1));
  const key = fields[fields.length - 1];
  if (!owner || typeof owner !== "object" || Array.isArray(owner) || key === undefined) throw new Error("Cannot edit a missing state field.");
  const property = Object.getOwnPropertyDescriptor(owner, key);
  if (!property || !("value" in property) || !property.writable) throw new Error("Cannot edit a missing or read-only state field.");
  return { owner: owner as Record<string, unknown>, key };
}

export function replaceField(value: unknown, fields: readonly string[], next: unknown): unknown {
  if (!fields.length) return next;
  const copy = structuredClone(value);
  const { owner, key } = fieldTarget(copy, fields);
  owner[key] = next;
  return copy;
}

export type StateWrite = {
  path: string;
  target: BindingPath;
  operand: StatePatch["set"][string];
  shape: Shape;
  source?: BindingPath;
};

/** Resolve declared destinations before reading any operands or changing state. */
export function statePatchWrites(patch: StatePatch, state: Record<string, unknown> | undefined, inRecord: boolean): StateWrite[] {
  return Object.entries(patch.set).map(([path, operand]) => {
    const target = bindingPath(path);
    if (target?.kind !== "state") throw new Error(`Invalid state destination "${path}".`);
    const fields = [target.key, ...target.fields];
    for (let end = 1; end < fields.length; end++) {
      if (Object.hasOwn(patch.set, "state." + fields.slice(0, end).join("."))) throw new Error(`Overlapping state destination "${path}".`);
    }
    const value = fieldValue(state, fields);
    const type = Array.isArray(value) ? "array" : typeof value;
    if (value === null || (type !== "object" && type !== "array" && type !== "number" && type !== "string" && type !== "boolean")) {
      throw new Error(`Declare a typed field at "${path}".`);
    }
    const shape: Shape = { type };
    let source: BindingPath | undefined;
    if (typeof operand === "object") {
      if (operand.from === "item" && inRecord) {
        if (type !== "object") throw new Error(`The whole row needs an object destination at "${path}".`);
      } else {
        source = bindingPath(operand.from, inRecord);
        if (!source) throw new Error(`Invalid source "${operand.from}" for "${path}".`);
      }
    } else if (!matchesShape(operand, shape)) throw new Error(`Expected ${type} at "${path}".`);
    return { path, target, operand, source, shape };
  });
}
