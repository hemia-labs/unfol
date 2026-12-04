import { mapChildren } from "./state-graph";
import { isPlainObject } from "@unfol/core";

type Values = Record<string, unknown>;

// Inspect the clone, where collection types are local and accessors have already been resolved.
function assertPrivateMemory(value: unknown, seen: WeakSet<object>): void {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (typeof WebAssembly !== "undefined" && value instanceof WebAssembly.Memory) return assertPrivateMemory(value.buffer, seen);
  if (ArrayBuffer.isView(value)) return assertPrivateMemory(value.buffer, seen);
  if (Object.prototype.toString.call(value) === "[object SharedArrayBuffer]") {
    throw new TypeError("Unfol: shared memory cannot be used in a schema 1.2 snapshot.");
  }
  if (value instanceof Map) {
    for (const [key, item] of value) { assertPrivateMemory(key, seen); assertPrivateMemory(item, seen); }
  } else if (value instanceof Set) {
    for (const item of value) assertPrivateMemory(item, seen);
  } else {
    if (value instanceof Error) assertPrivateMemory(value.cause, seen);
    for (const item of Object.values(value)) assertPrivateMemory(item, seen);
  }
}

export function snapshot<T>(value: T): T {
  const copy = structuredClone(value);
  assertPrivateMemory(copy, new WeakSet());
  return copy;
}

type BinaryValue = {
  buffer: ArrayBufferLike;
  properties: [PropertyKey, PropertyDescriptor][];
};

const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayType = Object.getOwnPropertyDescriptor(typedArrayPrototype, Symbol.toStringTag)!.get!;
const typedArrayBuffer = Object.getOwnPropertyDescriptor(typedArrayPrototype, "buffer")!.get!;
const dataViewBuffer = Object.getOwnPropertyDescriptor(DataView.prototype, "buffer")!.get!;

type LegacySnapshot = {
  copies: Map<object, object>;
  binary: Map<object, BinaryValue>;
  opaque: Set<object>;
};

function backingBuffer(view: ArrayBufferView): ArrayBufferLike {
  const getBuffer = typedArrayType.call(view) ? typedArrayBuffer : dataViewBuffer;
  return getBuffer.call(view) as ArrayBufferLike;
}

function builtinPrototype(prototype: object | null, type: Function): boolean {
  if (prototype === type.prototype) return true;
  const ctor = prototype && Object.getOwnPropertyDescriptor(prototype, "constructor")?.value;
  return typeof ctor === "function" && ctor.prototype === prototype &&
    Function.prototype.toString.call(ctor) === Function.prototype.toString.call(type);
}

function visitCollection(value: object, add: (item: unknown) => void): void {
  for (let prototype = Object.getPrototypeOf(value); prototype; prototype = Object.getPrototypeOf(prototype)) {
    // Native methods accept collections from other realms without calling host iterators.
    if (builtinPrototype(prototype, Map)) {
      const entries = collectionIterator(() => Map.prototype.entries.call(value));
      if (entries) for (const [key, item] of entries) { add(key); add(item); }
      return;
    }
    if (builtinPrototype(prototype, Set)) {
      const values = collectionIterator(() => Set.prototype.values.call(value));
      if (values) for (const item of values) add(item);
      return;
    }
  }
}

function collectionIterator<T>(open: () => T): T | undefined {
  try { return open(); }
  catch { /* A proxy or an object inheriting the prototype may have no collection slots. */ }
}

// An opaque object keeps its own references. Keep any backing group it reaches
// together with it, even across non-enumerable properties such as Error.cause.
function retainedBuffers(roots: Set<object>, groups: Map<ArrayBufferLike, object[]>): Set<ArrayBufferLike> {
  const retained = new Set<ArrayBufferLike>();
  const seen = new Set(roots);
  const pending = [...roots];
  function add(value: unknown) {
    if (value !== null && (typeof value === "object" || typeof value === "function") && !seen.has(value)) {
      seen.add(value);
      pending.push(value);
    }
  }
  for (const value of pending) {
    const view = ArrayBuffer.isView(value);
    const buffer = view ? backingBuffer(value) : value as ArrayBufferLike;
    if (groups.has(buffer)) retained.add(buffer);
    if (retained.size === groups.size) break;
    if (view) add(buffer);
    visitCollection(value, add);
    // Indexed elements are numbers or bigints. Only inspect custom properties.
    const typed = view && !!typedArrayType.call(value);
    for (const key of Reflect.ownKeys(value)) {
      if (typed && typeof key === "string" && /^(0|[1-9]\d*)$/.test(key)) continue;
      const prop = Object.getOwnPropertyDescriptor(value, key);
      if (prop && "value" in prop) add(prop.value);
    }
  }
  return retained;
}

// Legacy views accept opaque host objects. Copy plain containers around them so a
// mutable sibling cannot change the accepted data while a patch is being validated.
function legacyValue(value: unknown, snapshot: LegacySnapshot): unknown {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return value;
  const { copies, binary, opaque } = snapshot;
  const retain = () => { opaque.add(value); return value; };
  if (typeof value === "function") return retain();
  if (copies.has(value)) return copies.get(value);
  if (binary.has(value)) return value;
  const proto = Object.getPrototypeOf(value);
  const array = Array.isArray(value);
  if (array ? Array.isArray(proto) : isPlainObject(value)) {
    const keys = Reflect.ownKeys(value);
    for (const key of keys) {
      if (array && key === "length") continue;
      const field = Object.getOwnPropertyDescriptor(value, key)!;
      if (typeof key === "symbol" || !field.enumerable || !("value" in field) || typeof field.value === "function") return retain();
    }
    const copy = array ? new Array(value.length) : Object.create(proto === null ? null : Object.prototype);
    copies.set(value, copy);
    for (const key of Object.keys(value)) {
      Object.defineProperty(copy, key, { configurable: true, enumerable: true, writable: true,
        value: legacyValue((value as Values)[key], snapshot) });
    }
    return copy;
  }
  // Built-ins with custom properties or prototypes may carry identity, private
  // fields or host metadata that structuredClone silently removes.
  const ctor = proto && Object.getOwnPropertyDescriptor(proto, "constructor")?.value;
  const keys = Reflect.ownKeys(value);
  const builtin = (type: Function) => builtinPrototype(proto, type);
  const view = ArrayBuffer.isView(value);
  if (view || builtin(ArrayBuffer) || (typeof SharedArrayBuffer !== "undefined" && builtin(SharedArrayBuffer))) {
    const typed = view ? typedArrayType.call(value) as string | undefined : undefined;
    const buffer = view ? backingBuffer(value) : value as ArrayBufferLike;
    const type = typed ? Reflect.get(globalThis, typed) : view ? DataView : builtin(ArrayBuffer) ? ArrayBuffer : SharedArrayBuffer;
    const unsupportedType = typeof type !== "function" || !builtin(type);
    const properties: BinaryValue["properties"] = [];
    binary.set(value, { buffer, properties });
    if (unsupportedType) return retain();
    for (const key of keys) {
      if (typed && typeof key === "string" && /^(0|[1-9]\d*)$/.test(key)) continue;
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
      if ("value" in descriptor) descriptor.value = legacyValue(descriptor.value, snapshot);
      properties.push([key, descriptor]);
    }
    return value;
  }
  if (typeof ctor !== "function" || ctor.prototype !== proto) return retain();
  if (!keys.length && builtin(Map)) {
    const copy = new Map();
    copies.set(value, copy);
    for (const [key, item] of Map.prototype.entries.call(value)) copy.set(legacyValue(key, snapshot), legacyValue(item, snapshot));
    return copy;
  }
  if (!keys.length && builtin(Set)) {
    const copy = new Set();
    copies.set(value, copy);
    for (const item of Set.prototype.values.call(value)) copy.add(legacyValue(item, snapshot));
    return copy;
  }
  if (keys.length) return retain();
  try {
    const copy = structuredClone(value);
    if (builtin(Object.getPrototypeOf(copy).constructor)) { copies.set(value, copy); return copy; }
  } catch { /* Legacy hosts may expose values outside the structured clone format. */ }
  return retain();
}

export function snapshotValues(values: Values, allowOpaque = false): Values {
  if (allowOpaque) {
    const snapshot: LegacySnapshot = { copies: new Map(), binary: new Map(), opaque: new Set() };
    const { copies, binary, opaque } = snapshot;
    const result = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, legacyValue(value, snapshot)]));
    if (binary.size) {
      const groups = new Map<ArrayBufferLike, object[]>();
      for (const [value, { buffer }] of binary) {
        const group = groups.get(buffer) ?? [];
        group.push(value);
        groups.set(buffer, group);
      }
      const retain = retainedBuffers(opaque, groups);
      const replacements = new Map<object, object>();
      for (const [buffer, originals] of groups) {
        if (retain.has(buffer)) continue;
        try {
          const cloned = structuredClone(originals);
          originals.forEach((value, i) => replacements.set(value, cloned[i]!));
        } catch { /* Keep a detached or otherwise opaque backing group together. */ }
      }
      const replace = (value: unknown) => replacements.get(value as object) ?? value;
      for (const [original, copy] of replacements) {
        for (const [key, descriptor] of binary.get(original)!.properties) {
          if ("value" in descriptor) descriptor.value = replace(descriptor.value);
          Object.defineProperty(copy, key, descriptor);
        }
      }
      for (const container of copies.values()) mapChildren(container, replace);
      mapChildren(result, replace);
    }
    return result;
  }
  return snapshot(values);
}
