import { describe, expect, it } from "vitest";
import { snapshotState } from "./index";

describe("snapshotState", () => {
  it("deep-clones host state", () => {
    const draft = { note: "unsaved", nested: { tags: ["a"] } };
    const copy = snapshotState(draft);

    expect(copy).toEqual(draft);
    expect(copy).not.toBe(draft);
    expect(copy.nested).not.toBe(draft.nested);
    expect(copy.nested.tags).not.toBe(draft.nested.tags);
  });

  it("rejects shared memory at any depth", () => {
    expect(() => snapshotState({ draft: { shared: new SharedArrayBuffer(4) } }))
      .toThrow(/shared memory/);
  });
});
