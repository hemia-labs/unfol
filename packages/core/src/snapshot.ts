// Inspect the clone, where collection types are local and accessors have already been resolved.
function assertPrivateMemory(value: unknown, seen: WeakSet<object>): void {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  const tag = Object.prototype.toString.call(value);
  if (tag === "[object WebAssembly.Memory]") {
    return assertPrivateMemory((value as { buffer: ArrayBufferLike }).buffer, seen);
  }
  if (ArrayBuffer.isView(value)) return assertPrivateMemory(value.buffer, seen);
  if (tag === "[object SharedArrayBuffer]") {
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

/** Clone host state with the same private-memory rules the 1.2 Runtime applies. */
export function snapshotState<T>(value: T): T {
  const copy = structuredClone(value);
  assertPrivateMemory(copy, new WeakSet());
  return copy;
}
