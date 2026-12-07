import { expect, it, vi } from "vitest";
import { ActionTracker, type ActionContext } from "./action-status";

it("uses a fresh key when resubmitting a Map payload after another write succeeds", async () => {
  const tracker = new ActionTracker();
  const writes = new Map<string, string>();
  const keys: string[] = [];
  const send = (selection: string) => tracker.run("saving", "save", { selected: new Map([["choice", selection]]) }, ({ idempotencyKey }) => {
    keys.push(idempotencyKey);
    if (!writes.has(idempotencyKey)) writes.set(idempotencyKey, selection);
    if (keys.length === 1) throw new Error("Lost response");
  }, vi.fn());
  await expect(send("A")).rejects.toThrow("Lost response");
  await send("B");
  await send("A");
  expect([...writes.values()]).toEqual(["A", "B", "A"]);
  expect(new Set(keys).size).toBe(3);
});

it("keeps collection types, dates, and literal lookalikes distinct", async () => {
  const tracker = new ActionTracker();
  const keys = new Set<string>();
  const values = [new Date(0), new Date(0).toISOString(), new Map(), new Set(), {}, [], ["map", []],
    new Set(["A", "B"]), new Set(["B", "A"])];
  for (const value of values) {
    await expect(tracker.run("saving", "save", { value }, ({ idempotencyKey }) => {
      keys.add(idempotencyKey);
      throw new Error("Lost response");
    }, vi.fn())).rejects.toThrow("Lost response");
  }
  expect(keys.size).toBe(values.length);
});

it("rejects unsupported payloads before dispatch and preserves an uncertain retry", async () => {
  const tracker = new ActionTracker();
  const submit = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost response")).mockResolvedValue(undefined);
  const publish = vi.fn();
  const send = (value: unknown) => tracker.run("saving", "save", { value }, submit, publish);
  const cycle: Record<string, unknown> = { name: "A" };
  cycle.self = cycle;
  await expect(send(cycle)).rejects.toThrow("Lost response");
  await expect(send(new Uint8Array([1]))).rejects.toThrow("Unsupported tracked action argument");
  expect(submit).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenLastCalledWith("error", "saving");
  await send(structuredClone(cycle));
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
});

it("coalesces double submits and reuses the backend key after a committed response is lost", async () => {
  const tracker = new ActionTracker();
  const writes = new Set<string>();
  const status = vi.fn();
  let fail!: () => void;
  const submit = vi.fn(async ({ idempotencyKey }: ActionContext) => {
    writes.add(idempotencyKey);
    if (submit.mock.calls.length === 1) await new Promise<void>((_, reject) => { fail = () => reject(new Error("Lost response")); });
  });
  const send = (args = { id: 1, quantity: 2 }) => tracker.run("save", "orders.update", args, submit, status);
  const first = send();
  await send();
  expect(submit).toHaveBeenCalledTimes(1);
  fail();
  await expect(first).rejects.toThrow("Lost response");
  await send({ quantity: 2, id: 1 });
  await send();
  expect(writes.size).toBe(1);
  expect(status.mock.calls.map(([value]) => value)).toEqual(["pending", "error", "pending", "success"]);
});

it("publishes an error and allows a retry when the failure code cannot be read", async () => {
  const tracker = new ActionTracker();
  const failure = Object.defineProperty(new Error("Lost response"), "code", {
    get() { throw new Error("Unreadable error code"); },
  });
  const submit = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(failure).mockResolvedValue(undefined);
  const publish = vi.fn();
  const send = () => tracker.run("saving", "save", { id: 1 }, submit, publish);

  await expect(send()).rejects.toBe(failure);
  expect(publish).toHaveBeenLastCalledWith("error", "saving");
  await send();
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  expect(publish).toHaveBeenLastCalledWith("success", "saving");
});

it("reports a confirmed write after the status field is restored without dispatching again", async () => {
  const tracker = new ActionTracker();
  let finish!: () => void;
  const first = tracker.run("saving", "save", {}, () => new Promise<void>(resolve => { finish = resolve; }), vi.fn());
  tracker.retain({});
  finish();
  await first;

  tracker.retain({});
  tracker.retain({ saving: "idle" });
  const submit = vi.fn();
  const publish = vi.fn();
  await tracker.run("saving", "save", {}, submit, publish);
  expect(submit).not.toHaveBeenCalled();
  expect(publish).toHaveBeenCalledExactlyOnceWith("success", "saving");
});

it("keeps the last confirmation until another write succeeds", async () => {
  const tracker = new ActionTracker();
  const submit = vi.fn<(context: ActionContext) => void>();
  const publish = vi.fn();
  const send = (draft: string, invoke: (context: ActionContext) => void = submit) =>
    tracker.run("saving", "save", { draft }, invoke, publish);
  await send("A");
  await expect(send("B", () => { throw Object.assign(new Error("Changed"), { code: "CONFLICT" }); }))
    .rejects.toThrow("Changed");
  tracker.retain({});
  tracker.retain({ saving: "idle" });
  await send("A");
  expect(submit).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenLastCalledWith("success", "saving");

  await send("B");
  await send("A");
  expect(new Set(submit.mock.calls.map(([context]) => context.idempotencyKey)).size).toBe(3);
});

it("keeps out-of-order results and conflicts scoped to their own invocation", async () => {
  const tracker = new ActionTracker();
  let done!: () => void;
  const a = vi.fn(), b = vi.fn();
  const slow = tracker.run("a", "save", {}, () => new Promise<void>(resolve => { done = resolve; }), a);
  await expect(tracker.run("b", "save", {}, () => { throw Object.assign(new Error("Changed"), { code: "CONFLICT" }); }, b)).rejects.toThrow("Changed");
  done();
  await slow;
  expect(a.mock.calls).toEqual([["pending", "a"], ["success", "a"]]);
  expect(b.mock.calls).toEqual([["pending", "b"], ["conflict", "b"]]);
});

it("keeps the pending invocation and its retry key when the same event changes status fields", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  let loseResponse!: () => void;
  const submit = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockImplementationOnce(() => new Promise((_, reject) => { loseResponse = () => reject(new Error("Lost response")); }))
    .mockResolvedValue(undefined);
  const send = (slot: string) => tracker.run(slot, "save", {}, submit, publish, "editor.save.press");
  const first = send("saving");
  await send("renamed");
  expect(submit).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenNthCalledWith(2, "idle", "saving");
  expect(publish).toHaveBeenLastCalledWith("pending", "renamed");
  loseResponse();
  await expect(first).rejects.toThrow("Lost response");
  expect(publish).toHaveBeenLastCalledWith("error", "renamed");
  await send("saving");
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  expect(publish).toHaveBeenLastCalledWith("success", "saving");
});

it("retries the same event when its new status field already has a completed action", async () => {
  const tracker = new ActionTracker();
  const submit = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost response")).mockResolvedValue(undefined);
  await expect(tracker.run("saving", "save", {}, submit, vi.fn(), "editor.save.press")).rejects.toThrow("Lost response");
  await tracker.run("renamed", "preview", {}, vi.fn(), vi.fn(), "editor.preview.press");
  await tracker.run("renamed", "save", {}, submit, vi.fn(), "editor.save.press");
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
});

it("publishes pending results to their respective fields after a revision swaps two occupied slots", async () => {
  const tracker = new ActionTracker();
  const firstStatus = vi.fn(), secondStatus = vi.fn();
  let confirm!: () => void;
  let reject!: (error: Error) => void;
  const first = tracker.run("first", "save", {}, () => new Promise<void>(resolve => { confirm = resolve; }), firstStatus, "save");
  const second = tracker.run("second", "preview", {}, () => new Promise<void>((_, fail) => { reject = fail; }), secondStatus, "preview");
  const state = { first: "pending", second: "pending" };
  const revision = tracker.prepareRevision(state, () => new Map([["save", "second"], ["preview", "first"]]));
  expect(revision.state).toEqual(state);
  revision.commit(revision.state);
  confirm();
  await first;
  reject(new Error("Lost response"));
  await expect(second).rejects.toThrow("Lost response");
  expect(firstStatus).toHaveBeenLastCalledWith("success", "second");
  expect(secondStatus).toHaveBeenLastCalledWith("error", "first");
});

it("invalidates a prepared status move if the action settles before the revision commits", async () => {
  const tracker = new ActionTracker();
  const state: Record<string, string> = { saving: "idle", renamed: "idle" };
  const publish = vi.fn((status: string, slot: string) => { state[slot] = status; });
  const slots = () => new Map([["save", "renamed"]]);
  let confirm!: () => void;
  const action = tracker.run("saving", "save", {}, () => new Promise<void>(resolve => { confirm = resolve; }), publish, "save");
  const revision = tracker.prepareRevision(state, slots);
  expect(revision.state).toEqual({ saving: "idle", renamed: "pending" });
  expect(state).toEqual({ saving: "pending", renamed: "idle" });
  expect(revision.isCurrent()).toBe(true);
  confirm();
  await action;
  expect(revision.isCurrent()).toBe(false);
  expect(publish).toHaveBeenLastCalledWith("success", "saving");

  const refreshed = tracker.prepareRevision(state, slots);
  expect(refreshed.state).toEqual({ saving: "idle", renamed: "idle" });
  refreshed.commit(refreshed.state);
  const duplicate = vi.fn();
  await tracker.run("renamed", "save", {}, duplicate, publish, "save");
  expect(duplicate).not.toHaveBeenCalled();
  expect(publish).toHaveBeenLastCalledWith("success", "renamed");
});

it("keeps an uncertain retry key when a pending action takes the old slot", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const preview = vi.fn<(context: ActionContext) => void>().mockImplementationOnce(() => { throw new Error("Lost response"); });
  await expect(tracker.run("second", "preview", {}, preview, publish, "preview")).rejects.toThrow("Lost response");
  let finish!: () => void;
  const save = tracker.run("first", "save", {}, () => new Promise<void>(resolve => { finish = resolve; }), publish, "save");
  const revision = tracker.prepareRevision({ first: "pending", second: "error" },
    () => new Map([["save", "second"], ["preview", "first"]]));
  revision.commit(revision.state);
  await tracker.run("first", "preview", {}, preview, publish, "preview");
  expect(preview.mock.calls[1]).toEqual(preview.mock.calls[0]);
  finish();
  await save;
  expect(publish).toHaveBeenLastCalledWith("success", "second");
});

it.each([
  ["confirmed", "save"], ["uncertain", "save"], ["confirmed", "reject"], ["uncertain", "reject"],
] as const)("keeps a %s receipt when %s moves while another action is pending in the shared field", async (history, moved) => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const save = vi.fn<(context: ActionContext) => void>();
  if (history === "uncertain") save.mockImplementationOnce(() => { throw new Error("Lost response"); });
  const send = (slot: string) => tracker.run(slot, "save", {}, save, publish, "save");
  const initial = send("shared");
  if (history === "uncertain") await expect(initial).rejects.toThrow("Lost response");
  else await initial;

  let finish!: () => void;
  const rejecting = tracker.run("shared", "reject", {}, () => new Promise<void>(resolve => { finish = resolve; }), publish, "reject");
  const saveSlot = moved === "save" ? "separate" : "shared";
  const rejectSlot = moved === "reject" ? "separate" : "shared";
  const revision = tracker.prepareRevision({ shared: "pending", separate: "idle" },
    () => new Map([["save", saveSlot], ["reject", rejectSlot]]));
  revision.commit(revision.state);

  await send(saveSlot);
  const expectedCalls = history === "uncertain" ? 2 : 1;
  expect(save).toHaveBeenCalledTimes(expectedCalls);
  if (history === "uncertain") expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  finish();
  await rejecting;
  expect(publish).toHaveBeenLastCalledWith("success", rejectSlot);
  await send(saveSlot);
  expect(save).toHaveBeenCalledTimes(expectedCalls);
});

it.each(["confirmed", "uncertain"])("preserves the original event when another button leaves a %s retry in their shared field", async history => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const save = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost response")).mockResolvedValue(undefined);
  if (history === "uncertain") save.mockRejectedValueOnce(new Error("Lost retry response"));
  const send = (event: string) => tracker.run("shared", "save", { id: 17 }, save, publish, event);

  await expect(send("save")).rejects.toThrow("Lost response");
  if (history === "uncertain") await expect(send("alternate")).rejects.toThrow("Lost retry response");
  else await send("alternate");
  const revision = tracker.prepareRevision({ shared: history === "uncertain" ? "error" : "success", separate: "idle" },
    () => new Map([["save", "shared"], ["alternate", "separate"]]));
  revision.commit(revision.state);

  await send("save");
  expect(save).toHaveBeenCalledTimes(history === "uncertain" ? 3 : 2);
  expect(new Set(save.mock.calls.map(([context]) => context.idempotencyKey)).size).toBe(1);
  expect(publish).toHaveBeenLastCalledWith("success", "shared");
});

it.each(["save", "retry"])("publishes one confirmation to both events after %s changes fields during a retry", async moved => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  let finish!: () => void;
  const save = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost response"))
    .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }))
    .mockResolvedValue(undefined);
  const send = (slot: string, event: string) => tracker.run(slot, "save", { id: 17 }, save, publish, event);
  await expect(send("shared", "save")).rejects.toThrow("Lost response");
  const retrying = send("shared", "retry");

  const saveSlot = moved === "save" ? "separate" : "shared";
  const retrySlot = moved === "retry" ? "separate" : "shared";
  const revision = tracker.prepareRevision({ shared: "pending", separate: "idle" },
    () => new Map([["save", saveSlot], ["retry", retrySlot]]));
  revision.commit(revision.state);
  finish();
  await retrying;
  expect(publish).toHaveBeenLastCalledWith("success", retrySlot);

  await send(saveSlot, "save");
  expect(publish).toHaveBeenLastCalledWith("success", saveSlot);
  await send(retrySlot, "retry");
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
});

it("keeps confirmation for coalesced buttons that move together to a new field", async () => {
  const tracker = new ActionTracker();
  const save = vi.fn();
  const publish = vi.fn();
  await tracker.run("old", "save", {}, save, publish, "main");
  for (const event of ["alternate", "shortcut"]) await tracker.run("old", "save", {}, save, publish, event);
  const revision = tracker.prepareRevision({ old: "success", new: "idle" },
    () => new Map([["main", "old"], ["alternate", "new"], ["shortcut", "new"]]));
  revision.commit(revision.state);
  await tracker.run("new", "save", {}, save, publish, "shortcut");
  await tracker.run("new", "save", { changed: true }, save, publish, "alternate");
  await tracker.run("new", "save", { changed: true }, save, publish, "shortcut");
  await tracker.run("old", "save", {}, save, publish, "main");
  expect(save).toHaveBeenCalledTimes(2);
});

it.each(["confirmed", "uncertain"])("uses the newest %s write when independently used fields rejoin", async outcome => {
  const tracker = new ActionTracker();
  const writes = new Map<string, string>();
  const publish = vi.fn();
  const send = (event: string, slot: string, text: string) => tracker.run(slot, "save", { text }, ({ idempotencyKey }) => {
    if (writes.has(idempotencyKey)) return;
    writes.set(idempotencyKey, text);
    if (text === "revised" && outcome === "uncertain") throw new Error("Lost response");
  }, publish, event);
  await send("save", "shared", "approved");
  await send("alternate", "shared", "approved");

  const split = tracker.prepareRevision({ shared: "success", separate: "idle" },
    () => new Map([["save", "shared"], ["alternate", "separate"]]));
  split.commit(split.state);
  const newer = send("alternate", "separate", "revised");
  if (outcome === "uncertain") await expect(newer).rejects.toThrow("Lost response");
  else await newer;

  const rejoined = tracker.prepareRevision({ shared: "success" },
    () => new Map([["save", "shared"], ["alternate", "shared"]]));
  rejoined.commit(rejoined.state);
  await send("save", "shared", "revised");
  expect([...writes.values()]).toEqual(["approved", "revised"]);
  await send("save", "shared", "approved");
  await send("alternate", "shared", "approved");
  expect([...writes.values()]).toEqual(["approved", "revised", "approved"]);
});

it("blocks new writes in a rejoined field until both previous submissions settle", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  let finishFirst!: () => void;
  let finishSecond!: () => void;
  const first = tracker.run("shared", "save", { id: 1 }, () => new Promise<void>(resolve => { finishFirst = resolve; }), publish, "save");
  const second = tracker.run("separate", "save", { id: 2 }, () => new Promise<void>(resolve => { finishSecond = resolve; }), publish, "alternate");
  const rejoined = tracker.prepareRevision({ shared: "pending", separate: "pending" },
    () => new Map([["save", "shared"], ["alternate", "shared"]]));
  rejoined.commit(rejoined.state);
  finishFirst();
  await first;
  expect(publish).toHaveBeenLastCalledWith("pending", "shared");

  const third = vi.fn();
  await tracker.run("shared", "save", { id: 3 }, third, publish, "save");
  expect(third).not.toHaveBeenCalled();
  finishSecond();
  await second;
  expect(publish).toHaveBeenLastCalledWith("success", "shared");
  await tracker.run("shared", "save", { id: 3 }, third, publish, "save");
  expect(third).toHaveBeenCalledTimes(1);
});

it.each(["confirmed", "uncertain"])("keeps %s history when the new slot is temporarily occupied", async history => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const writes = new Set<string>();
  const submit = vi.fn(({ idempotencyKey }: ActionContext) => {
    writes.add(idempotencyKey);
    if (history === "uncertain" && submit.mock.calls.length === 1) throw new Error("Lost response");
  });
  const initial = tracker.run("old", "submit", {}, submit, publish, "submit");
  if (history === "uncertain") await expect(initial).rejects.toThrow("Lost response");
  else await initial;

  let finishSave!: () => void;
  let finishBlocker!: () => void;
  const save = tracker.run("saving", "save", {}, () => new Promise<void>(resolve => { finishSave = resolve; }), publish, "save");
  const blocker = tracker.run("new", "blocker", {}, () => new Promise<void>(resolve => { finishBlocker = resolve; }), publish, "blocker");
  const state = { saving: "pending", old: history === "uncertain" ? "error" : "success", new: "pending" };
  const revision = tracker.prepareRevision(state, () => new Map([["save", "old"], ["submit", "new"]]));
  expect(revision.state).toEqual({ saving: "idle", old: "pending", new: "pending" });
  revision.commit(revision.state);

  const retry = () => tracker.run("new", "submit", {}, submit, publish, "submit");
  await retry();
  expect(submit).toHaveBeenCalledTimes(1);
  finishBlocker();
  await blocker;
  await retry();
  expect(submit).toHaveBeenCalledTimes(history === "uncertain" ? 2 : 1);
  expect(writes.size).toBe(1);
  expect(publish).toHaveBeenLastCalledWith("success", "new");
  finishSave();
  await save;
  expect(publish).toHaveBeenLastCalledWith("success", "old");
});

it.each(["retained", "removed"])("keeps the receipt of a %s event when another event takes its slot", async disposition => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const submit = vi.fn<(context: ActionContext) => void>().mockImplementationOnce(() => { throw new Error("Lost response"); });
  await expect(tracker.run("old", "write", {}, submit, publish, "original")).rejects.toThrow("Lost response");
  let finish!: () => void;
  const blocker = tracker.run("new", "blocker", {}, () => new Promise<void>(resolve => { finish = resolve; }), publish, "blocker");
  const slots = new Map([["replacement", "old"]]);
  if (disposition === "retained") slots.set("original", "new");
  const revision = tracker.prepareRevision({ old: "error", new: "pending" }, () => slots);
  revision.commit(revision.state);

  await tracker.run("old", "write", {}, submit, publish, "replacement");
  finish();
  await blocker;
  if (disposition === "removed") {
    const restored = tracker.prepareRevision({ old: "success", new: "success" },
      () => new Map([["original", "new"], ["replacement", "old"]]));
    restored.commit(restored.state);
  }
  await tracker.run("new", "write", {}, submit, publish, "original");
  expect(submit).toHaveBeenCalledTimes(3);
  expect(submit.mock.calls[1]).not.toEqual(submit.mock.calls[0]);
  expect(submit.mock.calls[2]).toEqual(submit.mock.calls[0]);
});

it("restores the pending action that owns the slot when another action also moves there", async () => {
  const tracker = new ActionTracker();
  const firstStatus = vi.fn(), secondStatus = vi.fn();
  let finishFirst!: () => void;
  let finishSecond!: () => void;
  const first = tracker.run("first", "save", {}, () => new Promise<void>(resolve => { finishFirst = resolve; }), firstStatus, "save");
  const second = tracker.run("second", "preview", {}, () => new Promise<void>(resolve => { finishSecond = resolve; }), secondStatus, "preview");
  tracker.retain({ first: "pending" });
  const state = { first: "pending", second: "idle" };
  const revision = tracker.prepareRevision(state, () => new Map([["save", "second"], ["preview", "second"]]));
  expect(revision.state).toEqual({ first: "pending", second: "pending" });
  revision.commit(revision.state);
  finishFirst();
  finishSecond();
  await Promise.all([first, second]);
  expect(firstStatus).toHaveBeenLastCalledWith("success", "first");
  expect(secondStatus).toHaveBeenLastCalledWith("success", "second");
});

it("only reuses a key while its write is the latest one that may have committed", async () => {
  const tracker = new ActionTracker();
  const writes = new Map<string, string>();
  const send = (draft: string, loseResponse = false) => tracker.run("saving", "save", { draft }, ({ idempotencyKey }) => {
    if (!writes.has(idempotencyKey)) writes.set(idempotencyKey, draft);
    if (loseResponse) throw new Error("Lost response");
  }, vi.fn());

  await expect(send("A", true)).rejects.toThrow("Lost response");
  await expect(send("B", true)).rejects.toThrow("Lost response");
  await expect(tracker.run("saving", "save", { draft: "C" }, () => {
    throw Object.assign(new Error("Changed"), { code: "CONFLICT" });
  }, vi.fn())).rejects.toThrow("Changed");
  await expect(send("B", true)).rejects.toThrow("Lost response");
  expect([...writes.values()]).toEqual(["A", "B"]);
  await send("A");
  expect([...writes.values()]).toEqual(["A", "B", "A"]);
});

it("keeps the uncertain key if publishing the retry's pending status fails", async () => {
  const tracker = new ActionTracker();
  const submit = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost response")).mockResolvedValue(undefined);
  const send = (publish: (status: string) => void) => tracker.run("saving", "save", {}, submit, publish);
  await expect(send(vi.fn())).rejects.toThrow("Lost response");
  await expect(send(status => { if (status === "pending") throw new Error("Render failed"); })).rejects.toThrow("Render failed");
  await send(vi.fn());
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
});

it("generates UUIDv4 keys without randomUUID and reuses the key after a lost response", async () => {
  const tracker = new ActionTracker();
  const getRandomValues = vi.fn(crypto.getRandomValues.bind(crypto));
  vi.stubGlobal("crypto", { getRandomValues });
  try {
    const submit = vi.fn<(context: ActionContext) => Promise<void>>()
      .mockRejectedValueOnce(new Error("Lost response")).mockResolvedValue(undefined);
    await expect(tracker.run("saving", "save", { id: 1 }, submit, vi.fn())).rejects.toThrow("Lost response");
    await tracker.run("saving", "save", { id: 1 }, submit, vi.fn());
    await tracker.run("saving", "save", { id: 2 }, submit, vi.fn());
    const keys = submit.mock.calls.map(([context]) => context.idempotencyKey);
    expect(keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(getRandomValues).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllGlobals(); }
});

it("bounds receipts displaced by replaced editors", async () => {
  const tracker = new ActionTracker();
  for (let index = 0; index < 200; index++) {
    await tracker.run("saving", "save", { index }, vi.fn(), vi.fn(), `event-${index}`);
    const revision = tracker.prepareRevision({ saving: "success" },
      () => new Map([[`event-${index + 1}`, "saving"]]));
    revision.commit(revision.state);
  }
  const displaced = (tracker as unknown as { displaced: Map<string, unknown> }).displaced;
  expect(displaced.size).toBeLessThanOrEqual(64);
});

it("bounds receipts when both the event and the status field are replaced", async () => {
  const tracker = new ActionTracker();
  for (let index = 0; index < 200; index++) {
    const slot = `saving-${index}`;
    await tracker.run(slot, "save", { index }, vi.fn(), vi.fn(), `event-${index}`);
    const next = `saving-${index + 1}`;
    const revision = tracker.prepareRevision({ [next]: "idle" }, () => new Map([[`event-${index + 1}`, next]]));
    revision.commit(revision.state);
  }
  const internals = tracker as unknown as {
    attempts: Map<string, unknown>;
    displaced: Map<string, unknown>;
  };
  const retained = new Set([...internals.attempts.values(), ...internals.displaced.values()]);
  expect(retained.size).toBeLessThanOrEqual(65);
});

it("keeps a receipt while any of its events remains in the plan", async () => {
  const tracker = new ActionTracker();
  const submit = vi.fn();
  const publish = vi.fn();
  let revision = tracker.prepareRevision({ saving: "success" },
    () => new Map([["first", "saving"], ["second", "saving"]]));
  revision.commit(revision.state);
  await tracker.run("saving", "save", { value: 1 }, submit, publish, "first");
  await tracker.run("saving", "save", { value: 1 }, submit, publish, "second");
  expect(submit).toHaveBeenCalledTimes(1);

  const independent = Array.from({ length: 64 }, (_, index) =>
    [`event-${index}`, `saving-${index}`] as const);
  for (const [event, slot] of independent) {
    await tracker.run(slot, "save", { value: event }, submit, publish, event);
  }
  revision = tracker.prepareRevision({
    saving: "success",
    ...Object.fromEntries(independent.map(([, slot]) => [slot, "success"])),
  }, () => new Map([["first", "saving"], ["second", "saving"], ...independent]));
  revision.commit(revision.state);
  revision = tracker.prepareRevision({ saving: "success" }, () => new Map([["second", "saving"]]));
  revision.commit(revision.state);

  await tracker.run("saving", "save", { value: 1 }, submit, publish, "second");
  expect(submit).toHaveBeenCalledTimes(65);
});

it("bounds retired receipts after pending actions settle", async () => {
  const tracker = new ActionTracker();
  const finish: (() => void)[] = [];
  const runs = Array.from({ length: 80 }, (_, index) =>
    tracker.run(`saving-${index}`, "save", { index },
      () => new Promise<void>(resolve => { finish.push(resolve); }), vi.fn(), `event-${index}`));
  const revision = tracker.prepareRevision({}, () => new Map());
  revision.commit(revision.state);
  for (const resolve of finish) resolve();
  await Promise.all(runs);

  const internals = tracker as unknown as {
    attempts: Map<string, unknown>;
    displaced: Map<string, unknown>;
  };
  const retained = new Set([...internals.attempts.values(), ...internals.displaced.values()]);
  expect(retained.size).toBeLessThanOrEqual(64);
});

it("bounds retired event identities inside a live receipt", async () => {
  const tracker = new ActionTracker();
  const submit = vi.fn();
  const publish = vi.fn();
  let revision = tracker.prepareRevision({ saving: "idle" },
    () => new Map([["main", "saving"]]));
  revision.commit(revision.state);
  await tracker.run("saving", "save", { value: 1 }, submit, publish, "main");

  for (let index = 0; index < 200; index++) {
    const alternate = `alternate-${index}`;
    revision = tracker.prepareRevision({ saving: "success" },
      () => new Map([["main", "saving"], [alternate, "saving"]]));
    revision.commit(revision.state);
    await tracker.run("saving", "save", { value: 1 }, submit, publish, alternate);
    revision = tracker.prepareRevision({ saving: "success" }, () => new Map([["main", "saving"]]));
    revision.commit(revision.state);
  }

  expect(submit).toHaveBeenCalledTimes(1);
  const internals = tracker as unknown as {
    attempts: Map<string, { receipt?: { events: Set<string> } }>;
    displaced: Map<string, { receipt?: { events: Set<string> } }>;
  };
  const attempt = [...internals.attempts.values(), ...internals.displaced.values()]
    .find(candidate => candidate.receipt && candidate.receipt.events.has("main"));
  expect(attempt).toBeDefined();
  const retired = [...attempt!.receipt!.events].filter(event => event !== "main");
  expect(retired.length).toBeLessThanOrEqual(64);
  expect(attempt!.receipt!.events.has("main")).toBe(true);
});

it("keeps a pending event identity while trimming older receipt associations", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const submit = vi.fn();
  let revision = tracker.prepareRevision({ saving: "success" }, () => new Map([["A", "saving"]]));
  revision.commit(revision.state);
  await tracker.run("saving", "save", { id: "A" }, submit, publish, "A");
  const alternates = Array.from({ length: 64 }, (_, index) => `alternate-${index}`);
  revision = tracker.prepareRevision({ saving: "success" },
    () => new Map([["A", "saving"], ...alternates.map(event => [event, "saving"] as const)]));
  revision.commit(revision.state);
  for (const event of alternates) await tracker.run("saving", "save", { id: "A" }, submit, publish, event);

  let finishB!: () => void;
  const pending = tracker.run("saving", "save", { id: "B" },
    () => new Promise<void>(resolve => { finishB = resolve; }), publish, "B");
  revision = tracker.prepareRevision({ saving: "pending" },
    () => new Map([["A", "saving"], ["B", "saving"]]));
  revision.commit(revision.state);
  const moved = tracker.prepareRevision({ saving: "success", savingB: "idle" },
    () => new Map([["A", "saving"], ["B", "savingB"]]));
  expect(moved.state.savingB).toBe("pending");
  moved.commit(moved.state);
  finishB();
  await pending;
});

it("bounds retired event identities across the whole scope", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const main = { first: "main-1", second: "main-2" };
  let slots = new Map([["main-1", "saving-1"], ["main-2", "saving-2"]]);
  let revision = tracker.prepareRevision({ "saving-1": "success", "saving-2": "success" }, () => slots);
  revision.commit(revision.state);
  await tracker.run("saving-1", "save", { id: 1 }, vi.fn(), publish, "main-1");
  await tracker.run("saving-2", "save", { id: 2 }, vi.fn(), publish, "main-2");

  for (let index = 0; index < 200; index++) {
    const first = `alternate-1-${index}`, second = `alternate-2-${index}`;
    slots = new Map([
      ["main-1", "saving-1"], [first, "saving-1"],
      ["main-2", "saving-2"], [second, "saving-2"],
    ]);
    revision = tracker.prepareRevision({ "saving-1": "success", "saving-2": "success" }, () => slots);
    revision.commit(revision.state);
    await tracker.run("saving-1", "save", { id: 1 }, vi.fn(), publish, first);
    await tracker.run("saving-2", "save", { id: 2 }, vi.fn(), publish, second);
    slots = new Map([["main-1", "saving-1"], ["main-2", "saving-2"]]);
    revision = tracker.prepareRevision({ "saving-1": "success", "saving-2": "success" }, () => slots);
    revision.commit(revision.state);
  }

  const internals = tracker as unknown as {
    attempts: Map<string, { receipt?: { events: Set<string> } }>;
    displaced: Map<string, { receipt?: { events: Set<string> } }>;
  };
  const events = new Set<string>();
  for (const attempt of [...internals.attempts.values(), ...internals.displaced.values()]) {
    for (const event of attempt.receipt?.events ?? []) events.add(event);
  }
  const live = new Set(["main-1", "main-2"]);
  const retired = [...events].filter(event => !live.has(event));
  expect(retired.length).toBeLessThanOrEqual(64);
  expect(events.has("main-1")).toBe(true);
  expect(events.has("main-2")).toBe(true);
});

it("keeps the most recently retired event instead of the oldest submission", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const submit = vi.fn();
  let revision = tracker.prepareRevision({ saving: "success" }, () => new Map([["main", "saving"]]));
  revision.commit(revision.state);
  await tracker.run("saving", "save", { id: 1 }, submit, publish, "main");

  const alternates = Array.from({ length: 64 }, (_, index) => `alternate-${index}`);
  revision = tracker.prepareRevision({ saving: "success" },
    () => new Map([["main", "saving"], ["old", "saving"], ...alternates.map(event => [event, "saving"] as const)]));
  revision.commit(revision.state);
  for (const event of ["old", ...alternates]) await tracker.run("saving", "save", { id: 1 }, submit, publish, event);

  revision = tracker.prepareRevision({ saving: "success" },
    () => new Map([["main", "saving"], ["old", "saving"]]));
  revision.commit(revision.state);
  revision = tracker.prepareRevision({ saving: "success" }, () => new Map([["main", "saving"]]));
  revision.commit(revision.state);

  const internals = tracker as unknown as {
    attempts: Map<string, { receipt?: { events: Set<string> } }>;
    displaced: Map<string, { receipt?: { events: Set<string> } }>;
  };
  const attempt = [...internals.attempts.values(), ...internals.displaced.values()]
    .find(candidate => candidate.receipt?.events.has("main"));
  expect(attempt?.receipt?.events.has("old")).toBe(true);
});

it("drops a receipt that lost every event association", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const submit = vi.fn();
  const aAlternates = Array.from({ length: 65 }, (_, index) => `a-alternate-${index}`);
  const bAlternates = Array.from({ length: 64 }, (_, index) => `b-alternate-${index}`);
  const aEvents = ["main-a", ...aAlternates], bEvents = ["main-b", ...bAlternates];
  let revision = tracker.prepareRevision({ savingA: "success" },
    () => new Map(aEvents.map(event => [event, "savingA"] as const)));
  revision.commit(revision.state);
  await tracker.run("savingA", "save", { id: 1 }, submit, publish, "main-a");
  for (const event of aAlternates) await tracker.run("savingA", "save", { id: 1 }, submit, publish, event);

  revision = tracker.prepareRevision({ savingA: "success", savingB: "success" },
    () => new Map([...aEvents.map(event => [event, "savingA"] as const), ...bEvents.map(event => [event, "savingB"] as const)]));
  revision.commit(revision.state);
  await tracker.run("savingB", "save", { id: 2 }, submit, publish, "main-b");
  for (const event of bAlternates) await tracker.run("savingB", "save", { id: 2 }, submit, publish, event);

  revision = tracker.prepareRevision({ savingB: "success" },
    () => new Map(bEvents.map(event => [event, "savingB"] as const)));
  revision.commit(revision.state);
  revision = tracker.prepareRevision({}, () => new Map());
  revision.commit(revision.state);

  const internals = tracker as unknown as {
    attempts: Map<string, { receipt?: { events: Set<string> } }>;
    displaced: Map<string, { receipt?: { events: Set<string> } }>;
  };
  expect([...internals.attempts.values(), ...internals.displaced.values()]
    .some(attempt => attempt.receipt?.events.size === 0)).toBe(false);

  await tracker.run("savingA", "save", { id: 1 }, submit, publish, "main-a");
  expect(submit).toHaveBeenCalledTimes(3);
});

it("keeps an old submission that retired after newer attempts", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const submit = vi.fn();
  const others = Array.from({ length: 64 }, (_, index) => `other-${index}`);
  let slots = new Map([["A", "savingA"], ...others.map((event, index) => [event, `saving-${index}`] as const)]);
  let revision = tracker.prepareRevision({
    savingA: "success", ...Object.fromEntries(others.map((_, index) => [`saving-${index}`, "success"])),
  }, () => slots);
  revision.commit(revision.state);
  await tracker.run("savingA", "save", { id: "A" }, submit, publish, "A");
  for (const [index, event] of others.entries()) {
    await tracker.run(`saving-${index}`, "save", { id: index }, submit, publish, event);
  }
  expect(submit).toHaveBeenCalledTimes(65);

  revision = tracker.prepareRevision({ savingA: "success" }, () => new Map([["A", "savingA"]]));
  revision.commit(revision.state);
  revision = tracker.prepareRevision({}, () => new Map());
  revision.commit(revision.state);
  revision = tracker.prepareRevision({ savingA: "success" }, () => new Map([["A", "savingA"]]));
  revision.commit(revision.state);

  await tracker.run("savingA", "save", { id: "A" }, submit, publish, "A");
  expect(submit).toHaveBeenCalledTimes(65);
});

it("does not evict a retired receipt because active events occupy displaced", () => {
  const tracker = new ActionTracker() as unknown as {
    assignedSlots?: Map<string, string>;
    displaced: Map<string, unknown>;
    displace(attempt: unknown): void;
    trimRetired(): void;
    version: number;
  };
  const submission = (order: number) => ({
    signature: `signature-${order}`, context: { idempotencyKey: `key-${order}` }, order, outcome: "confirmed" as const,
  });
  const live = Array.from({ length: 64 }, (_, index) => `live-${index}`);
  tracker.assignedSlots = new Map(live.map((event, index) => [event, `saving-${index}`]));
  tracker.displace({ slot: "retired", event: "retired-event", status: "success",
    receipt: { submission: submission(0), events: new Set(["retired-event"]) } });
  for (const [index, event] of live.entries()) {
    tracker.displace({ slot: `saving-${index}`, event, status: "success",
      receipt: { submission: submission(index + 1), events: new Set([event]) } });
  }
  tracker.trimRetired();
  expect(tracker.displaced.has("retired-event")).toBe(true);
});

it("preserves a pending event retirement date until it settles", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const submits = vi.fn();
  const others = Array.from({ length: 64 }, (_, index) => `other-${index}`);
  const slots = new Map([["A", "savingA"], ...others.map((event, index) => [event, `saving-${index}`] as const)]);
  let revision = tracker.prepareRevision({
    savingA: "success", ...Object.fromEntries(others.map((_, index) => [`saving-${index}`, "success"])),
  }, () => slots);
  revision.commit(revision.state);

  let finishA!: () => void;
  const pending = tracker.run("savingA", "save", { id: "A" },
    () => new Promise<void>(resolve => { finishA = resolve; }), publish, "A");
  for (const [index, event] of others.entries()) {
    await tracker.run(`saving-${index}`, "save", { id: index }, submits, publish, event);
  }
  revision = tracker.prepareRevision({
    ...Object.fromEntries(others.map((_, index) => [`saving-${index}`, "success"])),
  }, () => new Map(others.map((event, index) => [event, `saving-${index}`] as const)));
  revision.commit(revision.state);
  revision = tracker.prepareRevision({}, () => new Map());
  revision.commit(revision.state);
  finishA();
  await pending;

  revision = tracker.prepareRevision({ "saving-0": "success" },
    () => new Map([[others[0]!, "saving-0"]]));
  revision.commit(revision.state);
  await tracker.run("saving-0", "save", { id: 0 }, submits, publish, others[0]!);
  expect(submits).toHaveBeenCalledTimes(64);
});

it("keeps the 64 most recently retired keys while retrying a lost response", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const recentSlots = new Map(Array.from({ length: 64 }, (_, index) => [`recent-${index}`, `saving-${index}`] as const));
  const allSlots = new Map([["A", "savingA"], ...recentSlots]);
  const recentState = Object.fromEntries(Array.from(recentSlots.values(), slot => [slot, "idle"]));
  const allState = { ...recentState, savingA: "idle" };
  const revise = (state: Record<string, unknown>, slots: ReadonlyMap<string, string>) => {
    const revision = tracker.prepareRevision(state, () => slots);
    revision.commit(revision.state);
  };

  let finishRetry!: () => void;
  const submitA = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost response"))
    .mockImplementationOnce(() => new Promise<void>(resolve => { finishRetry = resolve; }))
    .mockResolvedValue(undefined);
  const sendA = () => tracker.run("savingA", "save", { id: "A" }, submitA, publish, "A");
  revise(allState, allSlots);
  await expect(sendA()).rejects.toThrow("Lost response");
  const retry = sendA();
  expect(submitA.mock.calls[1]).toEqual(submitA.mock.calls[0]);

  const submitRecent = vi.fn<(context: ActionContext) => void>();
  for (const [event, slot] of recentSlots) await tracker.run(slot, "save", { id: event }, submitRecent, publish, event);
  revise(recentState, recentSlots);
  revise({}, new Map());
  finishRetry();
  await retry;

  revise(allState, allSlots);
  for (const [event, slot] of recentSlots) await tracker.run(slot, "save", { id: event }, submitRecent, publish, event);
  expect(submitRecent).toHaveBeenCalledTimes(64);
  await sendA();
  expect(submitA).toHaveBeenCalledTimes(3);
  expect(submitA.mock.calls[2]).not.toEqual(submitA.mock.calls[0]);
});

it("confirms one backend write when a tracked button is clicked twice", async () => {
  const tracker = new ActionTracker();
  const writes = new Map<string, unknown>();
  let finish!: () => void;
  const submit = vi.fn(async ({ idempotencyKey }: ActionContext) => {
    if (!writes.has(idempotencyKey)) writes.set(idempotencyKey, { id: 1, quantity: 2 });
    await new Promise<void>(resolve => { finish = resolve; });
  });
  const publish = vi.fn();
  const first = tracker.run("saving", "orders.update", { id: 1, quantity: 2 }, submit, publish, undefined, { retryable: true });
  await tracker.run("saving", "orders.update", { id: 1, quantity: 2 }, submit, publish, undefined, { retryable: true });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(writes.size).toBe(1);
  finish();
  await first;
  expect(writes.size).toBe(1);
  expect(publish).toHaveBeenLastCalledWith("success", "saving");
});

it("applies out-of-order responses to their own slots and confirms one write per action", async () => {
  const tracker = new ActionTracker();
  const writes = new Map<string, string>();
  const publish = vi.fn();
  let finishA!: () => void;
  let finishB!: () => void;
  const send = (slot: string, value: string, finish: (resolve: () => void) => void) =>
    tracker.run(slot, "save", { value }, async ({ idempotencyKey }) => {
      writes.set(idempotencyKey, value);
      await new Promise<void>(resolve => finish(resolve));
    }, publish, undefined, { retryable: true });
  const a = send("saving-a", "A", resolve => { finishA = resolve; });
  const b = send("saving-b", "B", resolve => { finishB = resolve; });

  finishB();
  await b;
  expect(publish).toHaveBeenLastCalledWith("success", "saving-b");
  expect(publish.mock.calls.filter(([status]) => status === "success")).toHaveLength(1);
  finishA();
  await a;
  expect(publish).toHaveBeenLastCalledWith("success", "saving-a");
  expect(writes.size).toBe(2);
  expect(new Set(writes.values())).toEqual(new Set(["A", "B"]));
});

it("retries a lost response with the same key and confirms one backend write", async () => {
  const tracker = new ActionTracker();
  const writes = new Map<string, unknown>();
  const keys: string[] = [];
  const submit = vi.fn(async ({ idempotencyKey }: ActionContext) => {
    keys.push(idempotencyKey);
    if (!writes.has(idempotencyKey)) writes.set(idempotencyKey, { id: 1, revision: 3 });
    if (keys.length === 1) throw new Error("Lost response");
  });
  const send = () => tracker.run("saving", "orders.update", { id: 1 }, submit, vi.fn(), undefined, { retryable: true });

  await expect(send()).rejects.toThrow("Lost response");
  await send();
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(writes.size).toBe(1);
  expect([...writes.values()]).toEqual([{ id: 1, revision: 3 }]);
});

it("uses a fresh key after an uncertain failure when the host disables retries", async () => {
  const tracker = new ActionTracker();
  const keys: string[] = [];
  const submit = vi.fn(({ idempotencyKey }: ActionContext) => {
    keys.push(idempotencyKey);
    throw new Error("Uncertain write");
  });
  const send = () => tracker.run("saving", "save", { id: 1 }, submit, vi.fn(), undefined, { retryable: false });

  await expect(send()).rejects.toThrow("Uncertain write");
  await expect(send()).rejects.toThrow("Uncertain write");
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe(keys[1]);
});

it("aborts only cancellable pending actions when its view is disposed", async () => {
  const tracker = new ActionTracker();
  let cancellableSignal!: AbortSignal;
  let ordinaryContext!: ActionContext;
  let finishCancellable!: () => void;
  let finishOrdinary!: () => void;
  const cancellable = tracker.run("cancellable", "save", {},
    context => { cancellableSignal = context.signal!; return new Promise<void>(resolve => { finishCancellable = resolve; }); },
    vi.fn(), undefined, { cancellable: true });
  const ordinary = tracker.run("ordinary", "save", {},
    context => { ordinaryContext = context; return new Promise<void>(resolve => { finishOrdinary = resolve; }); },
    vi.fn());

  tracker.abort();
  expect(cancellableSignal.aborted).toBe(true);
  expect(ordinaryContext.signal).toBeUndefined();
  finishCancellable();
  finishOrdinary();
  await Promise.all([cancellable, ordinary]);
});

it("does not resubmit a confirmed write when the host disables retries", async () => {
  const tracker = new ActionTracker();
  const submit = vi.fn();
  const send = () => tracker.run("saving", "save", { id: 1 }, submit, vi.fn(), undefined, { retryable: false });
  await send();
  await send();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("keeps event associations when a non-retryable replacement reuses the signature", async () => {
  const tracker = new ActionTracker();
  const keys: string[] = [];
  const submit = vi.fn(async ({ idempotencyKey }: ActionContext) => {
    keys.push(idempotencyKey);
    if (keys.length === 1) throw new Error("Lost response");
  });
  const publish = vi.fn();
  const send = (slot: string, event: string) =>
    tracker.run(slot, "save", { id: 1 }, submit, publish, event, { retryable: false });

  await expect(send("saving", "editor.retry.press")).rejects.toThrow("Lost response");
  await send("saving", "editor.save.press");
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe(keys[1]);

  await send("alternate", "editor.retry.press");
  expect(submit).toHaveBeenCalledTimes(2);
  expect(keys).toHaveLength(2);
  expect(publish).toHaveBeenLastCalledWith("success", "alternate");
});

it("does not resurrect an event association retired during a non-retryable submission", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const recent = Array.from({ length: 64 }, (_, index) => `recent-${index}`);
  const recentSlots = new Map(recent.map((event, index) => [event, `saving-${index}`] as const));
  const state = { savingA: "idle", ...Object.fromEntries(recent.map((_, index) => [`saving-${index}`, "idle"])) };
  const revise = (nextState: Record<string, unknown>, nextSlots: ReadonlyMap<string, string>) => {
    const revision = tracker.prepareRevision(nextState, () => nextSlots);
    revision.commit(revision.state);
  };
  revise(state, new Map([["A", "savingA"], ["B", "savingA"], ...recentSlots]));

  let finish!: () => void;
  const submit = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost response"))
    .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const send = (event: string) => tracker.run("savingA", "save", { id: 1 }, submit, publish, event, { retryable: false });

  await expect(send("A")).rejects.toThrow("Lost response");
  const pending = send("B");
  revise(state, new Map([["B", "savingA"], ...recentSlots]));
  for (const [index, event] of recent.entries()) {
    await tracker.run(`saving-${index}`, "save", { id: event }, vi.fn(), publish, event);
  }
  revise({ savingA: "idle" }, new Map([["B", "savingA"]]));
  finish();
  await pending;

  const internals = tracker as unknown as {
    attempts: Map<string, { receipt?: { events: Set<string> } }>;
    displaced: Map<string, { receipt?: { events: Set<string> } }>;
  };
  const events = new Set<string>();
  for (const attempt of [...internals.attempts.values(), ...internals.displaced.values()]) {
    for (const event of attempt.receipt?.events ?? []) events.add(event);
  }
  expect(events.has("B")).toBe(true);
  expect(events.has("A")).toBe(false);
});

it("merges a split association when a non-retryable replacement settles", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const revision = tracker.prepareRevision({ saving: "idle" },
    () => new Map([["A", "saving"], ["B", "saving"]]));
  revision.commit(revision.state);

  let finish!: () => void;
  const submit = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost response"))
    .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const send = (event: string) => tracker.run("saving", "save", { id: 1 }, submit, publish, event, { retryable: false });

  await expect(send("A")).rejects.toThrow("Lost response");
  const pending = send("B");
  const moved = tracker.prepareRevision({ saving: "pending", alternate: "idle" },
    () => new Map([["B", "saving"], ["A", "alternate"]]));
  moved.commit(moved.state);
  finish();
  await pending;

  const internals = tracker as unknown as {
    attempts: Map<string, { receipt?: { submission: { outcome: string }; events: Set<string> } }>;
    displaced: Map<string, { receipt?: { submission: { outcome: string }; events: Set<string> } }>;
  };
  const receipts = [...internals.attempts.values(), ...internals.displaced.values()]
    .flatMap(attempt => attempt.receipt ? [attempt.receipt] : []);
  const withA = receipts.filter(receipt => receipt.events.has("A"));
  const withB = receipts.filter(receipt => receipt.events.has("B"));
  expect(withA).toHaveLength(1);
  expect(withB).toHaveLength(1);
  expect(withA[0]!.submission).toBe(withB[0]!.submission);
  expect(withA[0]!.submission.outcome).toBe("confirmed");
});

it("does not transfer an association that was already separated before a replacement", async () => {
  const tracker = new ActionTracker();
  const publish = vi.fn();
  const initial = tracker.prepareRevision({ saving: "idle" },
    () => new Map([["A", "saving"], ["B", "saving"]]));
  initial.commit(initial.state);

  const submit = vi.fn<(context: ActionContext) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Lost A"))
    .mockRejectedValueOnce(new Error("Lost B"))
    .mockResolvedValue(undefined);
  const send = (slot: string, event: string) =>
    tracker.run(slot, "save", { id: 1 }, submit, publish, event, { retryable: false });

  await expect(send("saving", "A")).rejects.toThrow("Lost A");
  await expect(send("saving", "B")).rejects.toThrow("Lost B");
  const separated = tracker.prepareRevision({ saving: "error", alternate: "idle" },
    () => new Map([["B", "saving"], ["A", "alternate"]]));
  separated.commit(separated.state);

  await send("saving", "B");
  expect(submit).toHaveBeenCalledTimes(3);
  await send("alternate", "A");
  expect(submit).toHaveBeenCalledTimes(4);
  const keys = submit.mock.calls.map(([context]) => context.idempotencyKey);
  expect(new Set(keys).size).toBe(4);
});
