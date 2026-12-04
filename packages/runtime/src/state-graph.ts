import { isPlainObject } from "@unfol/core";

// These containers have already been copied; opaque legacy host objects never enter here.
export function mapChildren(container: object, map: (child: unknown) => unknown): void {
  if (container instanceof Map) {
    const entries = new Map<unknown, unknown>();
    for (const [key, value] of container) entries.set(map(key), map(value));
    if (entries.size !== container.size) throw new Error("Resolving references would merge distinct Map keys.");
    container.clear();
    for (const [key, value] of entries) container.set(key, value);
  } else if (container instanceof Set) {
    const values = new Set<unknown>();
    for (const value of container) values.add(map(value));
    if (values.size !== container.size) throw new Error("Resolving references would merge distinct Set members.");
    container.clear();
    for (const value of values) container.add(value);
  } else if (Array.isArray(container) || isPlainObject(container)) {
    const record = container as Record<string, unknown>;
    for (const key of Object.keys(record)) record[key] = map(record[key]);
  } else if (container instanceof Error && Object.hasOwn(container, "cause")) {
    container.cause = map(container.cause);
  }
}

type ResizableArrayBuffer = ArrayBuffer & {
  readonly resizable: boolean;
  readonly maxByteLength: number;
  resize(length: number): void;
};

function dataViewLength(view: DataView, target: ArrayBuffer): number | undefined {
  const source = view.buffer as ResizableArrayBuffer;
  const { byteOffset, byteLength } = view;
  if (!source.resizable || byteLength !== source.byteLength - byteOffset) return byteLength;

  // Probe a private copy. DataView exposes no direct length-tracking flag.
  if (byteLength === 0) {
    if (byteOffset === source.maxByteLength) {
      const destination = target as ResizableArrayBuffer;
      const capacity = destination.resizable ? destination.maxByteLength : destination.byteLength;
      if (capacity > byteOffset) throw new RangeError("Cannot rebind an empty DataView with ambiguous length tracking to a larger buffer.");
      return 0;
    }
    const probe = structuredClone(view);
    (probe.buffer as ResizableArrayBuffer).resize(byteOffset + 1);
    return probe.byteLength === 0 ? 0 : undefined;
  }

  const probe = structuredClone(view);
  (probe.buffer as ResizableArrayBuffer).resize(byteOffset);
  try {
    probe.getUint8(0);
  } catch (error) {
    // Fixed views become out of bounds. A tracking view remains valid but empty.
    if (error instanceof TypeError) return byteLength;
    if (error instanceof RangeError) return undefined;
    throw error;
  }
  throw new Error("Expected the DataView probe to be empty.");
}

function typedArrayTracksLength(view: ArrayBufferView): boolean {
  if (!(view.buffer as ResizableArrayBuffer).resizable) return false;
  let tracking = false;
  const constructor = Object.getOwnPropertyDescriptor(view, "constructor");
  // The native subarray operation forwards the length to species only for a
  // fixed view. The private view already exists and can serve as the result.
  Object.defineProperty(view, "constructor", { configurable: true, value: {
    [Symbol.species]: function (_buffer: ArrayBuffer, _offset: number, length?: number) {
      tracking = length === undefined;
      return view;
    },
  } });
  try {
    Uint8Array.prototype.subarray.call(view);
    return tracking;
  } finally {
    if (constructor) Object.defineProperty(view, "constructor", constructor);
    else Reflect.deleteProperty(view, "constructor");
  }
}

/** Recreate a structured-cloned view over a retained private buffer. */
export function rebindView(view: ArrayBufferView, buffer: ArrayBuffer): ArrayBufferView {
  if (view instanceof DataView) return new DataView(buffer, view.byteOffset, dataViewLength(view, buffer));
  const Type = view.constructor as {
    BYTES_PER_ELEMENT: number;
    new(buffer: ArrayBuffer, offset: number, length?: number): ArrayBufferView;
  };
  const size = Type.BYTES_PER_ELEMENT;
  if (!typedArrayTracksLength(view)) return new Type(buffer, view.byteOffset, view.byteLength / size);
  const length = (buffer as ResizableArrayBuffer).resizable ? undefined : Math.floor((buffer.byteLength - view.byteOffset) / size);
  return new Type(buffer, view.byteOffset, length);
}

/** Only keys reaching a repeated object need validation outside the edited path. */
export function sharedStateKeys(state: Record<string, unknown>): Set<string> {
  const firstKey = new WeakMap<object, string>();
  const shared = new Set<string>();
  function visit(value: unknown, key: string): void {
    if (!value || typeof value !== "object") return;
    const first = firstKey.get(value);
    if (first !== undefined) {
      shared.add(first);
      shared.add(key);
      return;
    }
    firstKey.set(value, key);
    if (ArrayBuffer.isView(value)) visit(value.buffer, key);
    else if (value instanceof Map) {
      for (const [entry, item] of value) { visit(entry, key); visit(item, key); }
    } else if (value instanceof Set) {
      for (const item of value) visit(item, key);
    } else {
      if (value instanceof Error) visit(value.cause, key);
      for (const item of Object.values(value)) visit(item, key);
    }
  }
  for (const [key, value] of Object.entries(state)) visit(value, key);
  return shared;
}
