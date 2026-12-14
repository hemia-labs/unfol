import { createQueryHost } from "@unfol/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureFocus, revisionState } from "./view-model";
import {
  createUnfol,
  defineComponent,
  MountError,
  type ActionContext,
  type ActionHandler,
  type PropType,
  type RuntimeOptions,
  type UISpec,
  type View,
} from "./index";

const Stack = defineComponent({
  acceptsChildren: true,
  mount() {
    return { element: document.createElement("div") };
  },
});

const Heading = defineComponent({
  props: { text: { type: "string" } },
  mount({ props }) {
    const element = document.createElement("h1");
    element.textContent = String(props.text);
    return { element };
  },
});

const Input = defineComponent({
  props: {
    label: { type: "string" },
    value: { type: "string", editable: true },
  },
  mount({ props, writeBinding }) {
    const element = document.createElement("label");
    const caption = document.createElement("span");
    const field = document.createElement("input");
    element.append(caption, field);

    function update(next: Record<string, unknown>) {
      caption.textContent = String(next.label);
      if (field.value !== next.value) field.value = String(next.value);
    }
    update(props);

    const onInput = () => writeBinding("value", field.value);
    field.addEventListener("input", onInput);

    return {
      element,
      update,
      unmount() {
        field.removeEventListener("input", onInput);
      },
    };
  },
});

const Button = defineComponent({
  props: { text: { type: "string" } },
  events: ["press"],
  mount({ props, emit }) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = String(props.text);
    const onClick = () => emit("press");
    element.addEventListener("click", onClick);

    return {
      element,
      update(next) {
        element.textContent = String(next.text);
      },
      unmount() {
        element.removeEventListener("click", onClick);
      },
    };
  },
});

const Table = defineComponent({
  props: {
    columns: { type: "array" },
    rows: { type: "array" },
  },
  mount({ props }) {
    const element = document.createElement("table");
    const body = document.createElement("tbody");
    element.append(body);

    function update(next: Record<string, unknown>) {
      body.replaceChildren();
      const columns = next.columns as string[];
      for (const row of next.rows as Array<Record<string, unknown>>) {
        const tr = body.insertRow();
        for (const column of columns) tr.insertCell().textContent = String(row[column] ?? "");
      }
    }
    update(props);

    return { element, update };
  },
});

const spec: UISpec = {
  schemaVersion: "1.0",
  id: "order-search",
  state: { query: "" },
  root: {
    type: "Stack",
    children: [
      { type: "Heading", props: { text: "My orders" } },
      {
        type: "Input",
        props: { label: "Order number" },
        bind: { value: "state.query" },
      },
      {
        type: "Button",
        props: { text: "Search" },
        on: {
          press: {
            action: "orders.search",
            args: { query: { from: "state.query" } },
          },
        },
      },
      {
        type: "Table",
        props: { columns: ["orderNumber", "status"] },
        bind: { rows: "data.orders" },
      },
    ],
  },
};

function mountInteractive(action: ActionHandler = () => {}, options?: RuntimeOptions) {
  const container = document.createElement("div");
  document.body.append(container);
  const runtime = createUnfol(
    {
      components: { Stack, Heading, Input, Button, Table },
      actions: { "orders.search": action },
    },
    options,
  );
  const view = runtime.mount(container, spec, { data: { orders: [] } });
  return { container, runtime, view };
}

function typeQuery(input: HTMLInputElement, query: string): void {
  input.value = query;
  input.dispatchEvent(new Event("input"));
}

it("refreshes registered reads once per filter patch and isolates late results across revisions and unmount", async () => {
  const calls: { args: Record<string, unknown>; signal: AbortSignal; finish(value: unknown): void }[] = [];
  const catalog = { queries: { lookup: { description: "Search", args: { term: { type: "string" }, page: { type: "number" } },
    initial: "", result: { type: "string" }, output: "answer" } } } as const;
  const queries = createQueryHost({ lookup: (args, { signal }) =>
    new Promise(resolve => calls.push({ args, signal, finish: resolve })) });
  const runtime = createUnfol({ components: { Stack, Button, Input }, queries, catalog });
  const container = document.createElement("div");
  const querySpec: UISpec = {
    schemaVersion: "1.2", id: "search", state: { filters: { term: "a" }, page: 4, note: "" },
    queries: [{ query: "lookup", args: { term: { from: "state.filters.term" }, page: { from: "state.page" } } }],
    root: { type: "Stack", children: [
      { type: "Input", props: { label: "" }, bind: { value: "state.note" } },
      { type: "Button", bind: { text: "data.answerStatus" }, on: { press: { action: "state.patch", patch: {
        set: { "state.filters.term": "b", "state.page": 1 },
      } } } },
      { type: "Button", bind: { text: "data.answer" } },
    ] },
  };
  const view = runtime.mount(container, querySpec);
  const buttons = container.querySelectorAll("button");
  typeQuery(container.querySelector("input")!, "draft");
  expect(calls.map(call => call.args)).toEqual([{ term: "a", page: 4 }]);
  buttons[0]!.click();
  buttons[0]!.click();
  expect(calls.map(call => call.args)).toEqual([{ term: "a", page: 4 }, { term: "b", page: 1 }]);
  expect(calls[0]!.signal.aborted).toBe(true);
  expect(buttons[0]!.textContent).toBe("loading");
  expect(() => view.updateSpec({ ...querySpec, queries: [{ query: "missing" }] })).toThrow("unknown query");
  calls[1]!.finish("latest");
  calls[0]!.finish("obsolete");
  await Promise.resolve();
  expect(container.textContent).toBe("readylatest");
  view.updateSpec(querySpec);
  expect(calls).toHaveLength(3);
  calls[2]!.finish(123);
  await Promise.resolve();
  expect(container.textContent).toBe("error");
  expect(() => view.updateData({ answer: "external" })).toThrow("read-only");
  view.updateSpec(querySpec);
  view.unmount();
  expect(calls[3]!.signal.aborted).toBe(true);
  calls[3]!.finish("late");
  await Promise.resolve();
  expect(container.textContent).toBe("");
  const reopened = runtime.mount(container, querySpec);
  calls[4]!.signal.addEventListener("abort", () => container.querySelector("button")!.click());
  reopened.unmount();
  expect(calls).toHaveLength(5);
});

it("writes only the current repeat row and leaves the view state intact", () => {
  const runtime = createUnfol({ components: { Stack, Input, Button } });
  const container = document.createElement("div");
  document.body.append(container);
  runtime.mount(container, {
    schemaVersion: "1.2", state: { value: "filter" }, root: { type: "Stack", children: [
      { type: "Input", bind: { value: "state.value" } },
      { type: "Stack", repeat: { from: "data.records", key: "id", state: { value: "closed" }, template: {
        type: "Stack", children: [
          { type: "Input", bind: { value: "state.value" } },
          { type: "Button", props: { text: "Open" }, on: {
            press: { action: "state.set", setState: { path: "state.value", value: "open" } },
          } },
        ],
      } } },
    ] },
  }, { data: { records: [{ id: "a" }, { id: "b" }] } });
  container.querySelector("button")!.click();
  expect(Array.from(container.querySelectorAll("input"), input => input.value)).toEqual(["filter", "open", "closed"]);
});

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("interactive view", () => {
  it("writes the field to state and dispatches only on press", () => {
    const action = vi.fn();
    const { container } = mountInteractive(action);
    const input = container.querySelector("input")!;

    typeQuery(input, "A-17");
    expect(action).not.toHaveBeenCalled();

    container.querySelector("button")!.click();
    expect(action).toHaveBeenCalledTimes(1);
    expect(action.mock.calls[0]![0]).toEqual({ query: "A-17" });
    expect(action.mock.calls[0]![1]).toHaveProperty("updateData");
  });

  it("renders updateData rows and preserves the input value and focus", () => {
    let pending: View | undefined;
    const action = vi.fn((_args: Record<string, unknown>, view: View) => {
      pending = view;
    });
    const { container } = mountInteractive(action);
    const input = container.querySelector("input")!;

    typeQuery(input, "A-17");
    input.focus();
    expect(document.activeElement).toBe(input);

    container.querySelector("button")!.click();
    input.focus();
    pending!.updateData({ orders: [{ orderNumber: "A-17", status: "Preparing" }] });

    const table = container.querySelector("table")!;
    expect(table.textContent).toContain("A-17");
    expect(table.textContent).toContain("Preparing");
    expect(input.value).toBe("A-17");
    expect(document.activeElement).toBe(input);
  });

  it("rejects the whole updateData patch when a bound value is invalid", () => {
    const { container, view } = mountInteractive();
    view.updateData({ orders: [{ orderNumber: "A-17", status: "Preparing" }] });
    const table = container.querySelector("table")!;
    const previous = table.innerHTML;

    expect(() => view.updateData({ orders: null, total: 4 })).toThrow(
      /Prop "rows" of "Table".*data\.orders/,
    );
    expect(table.innerHTML).toBe(previous);
  });

  it("ignores updateData after unmount", () => {
    const { container, view } = mountInteractive();

    view.unmount();

    expect(() => view.updateData({ orders: [{ orderNumber: "A-17", status: "Preparing" }] })).not.toThrow();
    expect(container.innerHTML).toBe("");
  });

  it("reports rejected async actions through onError", async () => {
    const failure = new Error("search failed");
    const onError = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    const runtime = createUnfol(
      {
        components: { Stack, Heading, Input, Button, Table },
        actions: {
          "orders.search": async () => {
            throw failure;
          },
        },
      },
      { onError },
    );
    const view = runtime.mount(container, spec, { data: { orders: [] } });

    typeQuery(container.querySelector("input")!, "A-17");
    container.querySelector("button")!.click();

    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalledWith(failure, { action: "orders.search", view });
  });

  it("reports synchronous action failures through onError", () => {
    const failure = new Error("search failed synchronously");
    const onError = vi.fn();
    const { container, view } = mountInteractive(() => {
      throw failure;
    }, { onError });

    container.querySelector("button")!.click();

    expect(onError).toHaveBeenCalledExactlyOnceWith(failure, { action: "orders.search", view });
  });

  it("ignores rejected actions from a view that was replaced", async () => {
    const onError = vi.fn();
    let reject!: (reason: unknown) => void;
    const result = new Promise<void>((_, rejectAction) => {
      reject = rejectAction;
    });
    const action = vi.fn(() => result);
    const { container, runtime, view } = mountInteractive(action, { onError });

    container.querySelector("button")!.click();
    const replacement = runtime.mount(container, spec, { data: { orders: [] } });
    reject(new Error("search finished after replacement"));
    await Promise.resolve();

    expect(action).toHaveBeenCalledTimes(1);
    expect(view.active).toBe(false);
    expect(replacement.active).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it.each(["spec", "options"])("isolates nested initial state from %s", (source) => {
    const state = { selection: { orders: [] as string[] } };
    const selections: string[][] = [];
    const Selection = defineComponent({
      props: { value: { type: "object", editable: true } },
      mount({ props }) {
        selections.push((props.value as typeof state.selection).orders);
        return { element: document.createElement("div") };
      },
    });
    const runtime = createUnfol({ components: { Selection } });
    const selectionSpec = {
      schemaVersion: "1.0",
      state: source === "spec" ? state : undefined,
      root: { type: "Selection", bind: { value: "state.selection" } },
    };
    const options = source === "options" ? { state } : undefined;
    const mount = () => runtime.mount(document.createElement("div"), selectionSpec, options);
    mount();
    mount();
    selections[0]!.push("A-17");
    mount();

    expect(selections).toEqual([["A-17"], [], []]);
    expect(state.selection.orders).toEqual([]);
  });

  it("ignores emitted events after unmount", () => {
    const action = vi.fn();
    let emitPress: (() => void) | undefined;
    const LeakyButton = defineComponent({
      events: ["press"],
      mount({ emit }) {
        emitPress = () => emit("press");
        return { element: document.createElement("button") };
      },
    });
    const leakySpec: UISpec = {
      schemaVersion: "1.0",
      root: {
        type: "LeakyButton",
        on: { press: { action: "orders.search", args: {} } },
      },
    };
    const container = document.createElement("div");
    const runtime = createUnfol({
      components: { LeakyButton },
      actions: { "orders.search": action },
    });
    const view = runtime.mount(container, leakySpec);

    view.unmount();
    emitPress!();

    expect(action).not.toHaveBeenCalled();
  });

  it.each(["data", "state"])("rejects reentrant %s writes and can retry the interrupted render", (source) => {
    let view: View;
    let reenter = true;
    const update = vi.fn();
    const runtime = createUnfol({ components: { Field: defineComponent({
      props: { text: { type: "string" }, value: { type: "string", editable: true } },
      mount({ props, writeBinding }) {
        const element = document.createElement("p");
        element.textContent = String(props.value);
        return {
          element,
          update(props) {
            update();
            if (reenter && update.mock.calls.length === 1) {
              if (source === "data") view.updateData({ text: props.text });
              else writeBinding("value", "nested update");
            }
            element.textContent = `${props.value}: ${props.text}`;
          },
        };
      },
    }) } });
    const container = document.createElement("div");
    view = runtime.mount(container, {
      schemaVersion: "1.0", state: { value: "original" },
      root: { type: "Field", bind: { text: "data.text", value: "state.value" } },
    }, { data: { text: "before" } });
    expect(() => view.updateData({ text: "after" })).toThrow(/during a component update/);
    expect(update).toHaveBeenCalledTimes(1);
    reenter = false;
    view.updateData({});
    expect(container.textContent).toBe("original: after");
  });

  it("re-renders a data binding when the patch repeats the same array reference", () => {
    const { container, view } = mountInteractive();
    const orders = [{ orderNumber: "A-17", status: "Preparing" }];

    view.updateData({ orders });
    orders.push({ orderNumber: "B-22", status: "Delivered" });
    view.updateData({ orders });

    expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(container.querySelector("table")!.textContent).toContain("B-22");
  });

  it("retries an affected update after update() throws", () => {
    let fail = false;
    const Flaky = defineComponent({
      props: { rows: { type: "array" } },
      mount({ props }) {
        const element = document.createElement("div");
        const render = (next: Record<string, unknown>) => {
          if (fail) {
            fail = false;
            throw new Error("render failed");
          }
          element.textContent = String((next.rows as unknown[]).length);
        };
        render(props);
        return { element, update: render };
      },
    });
    const rows = [{ id: "A-17" }];
    const flakySpec: UISpec = {
      schemaVersion: "1.0",
      root: { type: "Flaky", bind: { rows: "data.rows" } },
    };
    const container = document.createElement("div");
    const runtime = createUnfol({ components: { Flaky } });
    const view = runtime.mount(container, flakySpec, { data: { rows: [] } });

    fail = true;
    expect(() => view.updateData({ rows })).toThrow("render failed");

    view.updateData({ rows });
    expect(container.textContent).toBe("1");
  });

  it("blocks actions until all components affected by a failed patch catch up", () => {
    const action = vi.fn();
    let fail = true;
    const FlakyTable = defineComponent({
      ...Table,
      mount(context) {
        const table = Table.mount(context);
        return {
          ...table,
          update(next) {
            if (fail) throw new Error("render failed");
            table.update?.(next);
          },
        };
      },
    });
    const table = spec.root.children![3]!;
    const button = spec.root.children![2]!;
    const updateSpec: UISpec = {
      ...spec,
      root: {
        type: "Stack",
        children: [
          table,
          { ...table, type: "FlakyTable" },
          table,
          { ...button, on: { press: { action: "use", args: { orders: { from: "data.orders" } } } } },
        ],
      },
    };
    const runtime = createUnfol({ components: { Stack, Table, FlakyTable, Button }, actions: { use: action } });
    const container = document.createElement("div");
    const view = runtime.mount(container, updateSpec, { data: { orders: [] } });
    const orders = [{ orderNumber: "A-17", status: "Preparing" }];

    expect(() => view.updateData({ orders })).toThrow("render failed");
    expect(container.querySelectorAll("tbody tr")).toHaveLength(1);
    container.querySelector("button")!.click();
    expect(action).not.toHaveBeenCalled();

    fail = false;
    view.updateData({});
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
    container.querySelector("button")!.click();
    expect(action).toHaveBeenCalledExactlyOnceWith({ orders }, view);
  });

  it("does not reparse bindings or validate unrelated data during updates", () => {
    const readType = vi.fn(() => "string" as const);
    const Label = defineComponent({
      props: { text: { get type() { return readType(); } } },
      mount: () => ({ element: document.createElement("span") }),
    });
    const runtime = createUnfol({
      components: { Stack, Heading, Input, Button, Table, Label },
      actions: { "orders.search": () => {} },
    });
    const container = document.createElement("div");
    const view = runtime.mount(container, {
      ...spec,
      root: { type: "Stack", children: [
        ...spec.root.children!,
        ...Array.from({ length: 1_000 }, () => ({ type: "Label", bind: { text: "data.label" } })),
      ] },
    }, { data: { orders: [], label: "unchanged" } });
    expect(readType).toHaveBeenCalledTimes(1_000);
    readType.mockClear();

    const input = container.querySelector("input")!;
    const split = vi.spyOn(String.prototype, "split");
    let parsedRoutes: string[];
    try {
      typeQuery(input, "A-17");
      view.updateData({ orders: [] });
      parsedRoutes = split.mock.contexts.map((value) => String(value));
    } finally {
      split.mockRestore();
    }
    expect(parsedRoutes).not.toContain("data.label");
    expect(parsedRoutes).not.toContain("state.query");
    expect(parsedRoutes).not.toContain("data.orders");
    expect(readType).not.toHaveBeenCalled();
  });

  it("reports an unregistered action before mounting", () => {
    const container = document.createElement("div");
    const runtime = createUnfol({
      components: { Stack, Heading, Input, Button, Table },
    });

    let error: unknown;
    try {
      runtime.mount(container, spec, { data: { orders: [] } });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({
      code: "UNKNOWN_ACTION",
      path: "root.children[2].on.press.action",
      reference: "orders.search",
    });
    expect(container.innerHTML).toBe("");
  });

  it("rejects an editable binding to data", () => {
    const invalid = structuredClone(spec);
    invalid.root.children![1]!.bind!.value = "data.query";
    const container = document.createElement("div");
    const runtime = createUnfol({
      components: { Stack, Heading, Input, Button, Table },
      actions: { "orders.search": () => {} },
    });

    let error: unknown;
    try {
      runtime.mount(container, invalid, { data: { orders: [], query: "" } });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({
      code: "INVALID_BINDING",
      path: "root.children[1].bind.value",
      reference: "data.query",
    });
  });

  it("rejects a binding to a missing initial route", () => {
    const container = document.createElement("div");
    const runtime = createUnfol({
      components: { Stack, Heading, Input, Button, Table },
      actions: { "orders.search": () => {} },
    });

    let error: unknown;
    try {
      runtime.mount(container, spec);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({
      code: "INVALID_BINDING",
      path: "root.children[3].bind.rows",
      reference: "data.orders",
    });
  });

  it("rejects an event the component does not declare", () => {
    const invalid = structuredClone(spec);
    invalid.root.children![2]!.on!.click = invalid.root.children![2]!.on!.press!;
    delete invalid.root.children![2]!.on!.press;
    const container = document.createElement("div");
    const runtime = createUnfol({
      components: { Stack, Heading, Input, Button, Table },
      actions: { "orders.search": () => {} },
    });

    let error: unknown;
    try {
      runtime.mount(container, invalid, { data: { orders: [] } });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({
      code: "UNKNOWN_EVENT",
      path: "root.children[2].on.click",
      reference: "click",
    });
  });

  it("reports a missing action source before calling the host", () => {
    const invalid = structuredClone(spec);
    invalid.root.children![2]!.on!.press!.args!.query!.from = "state.missing";
    const action = vi.fn();
    const container = document.createElement("div");
    const runtime = createUnfol({
      components: { Stack, Heading, Input, Button, Table },
      actions: { "orders.search": action },
    });

    let error: unknown;
    try {
      runtime.mount(container, invalid, { data: { orders: [] } });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({
      code: "UNKNOWN_SOURCE",
      path: "root.children[2].on.press.args.query",
      reference: "state.missing",
    });
    expect(action).not.toHaveBeenCalled();
  });
});

describe("declarative keyed collections", () => {
  const record = (id: string) => ({ id, name: id, token: id + "-token" });
  const spec: UISpec = {
    schemaVersion: "1.1",
    root: { type: "Stack", repeat: { from: "data.items", key: "id", state: { text: "" },
      template: { type: "Stack", children: [
        { type: "Input", bind: { label: "data.name", value: "state.text" } },
        { type: "Button", props: { text: "Save" }, on: { press: { action: "save", args: {
          id: { from: "data.id" }, value: { from: "state.text" }, token: { from: "data.token" },
        } } } },
      ] } } },
  };
  it("rejects an invalid patch atomically and reads the latest record when saving", () => {
    const save = vi.fn();
    const host = document.createElement("div");
    const runtime = createUnfol({ components: { Stack, Input, Button }, actions: { save } });
    const a = record("A");
    const b = record("B");
    const view = runtime.mount(host, spec, { data: { items: [a, b] } });
    const input = host.querySelector("input")!;
    typeQuery(input, "draft for A");
    for (const bad of [[b, b], [b, { id: "C", name: 1 }], [b, { id: "C", name: "C" }], null]) {
      expect(() => view.updateData({ items: bad })).toThrow();
      expect(host.querySelector("input")).toBe(input);
      expect(input.value).toBe("draft for A");
    }
    view.updateData({ items: [b, { ...a, token: "latest" }] });
    expect(host.querySelectorAll("input")[1]).toBe(input);
    host.querySelectorAll("button")[1]!.click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ id: "A", value: "draft for A", token: "latest" }, view);
  });

  it("checks the template even when empty and invalidates handlers when a key leaves", () => {
    const emissions: (() => void)[] = [];
    const cleanup = vi.fn();
    const save = vi.fn();
    const Observer = defineComponent({ ...Button, mount({ emit }) {
      emissions.push(() => emit("press"));
      return { element: document.createElement("button"), unmount: cleanup };
    } });
    const runtime = createUnfol({ components: { Stack, Input, Button: Observer }, actions: { save } });
    const host = document.createElement("div");
    const invalid = structuredClone(spec);
    invalid.root.repeat!.template.type = "Missing";
    expect(() => runtime.mount(host, invalid, { data: { items: [] } })).toThrow(MountError);
    const view = runtime.mount(host, spec, { data: { items: [] } });
    view.updateData({ items: [record("A")] });
    typeQuery(host.querySelector("input")!, "old draft");
    view.updateData({ items: [] });
    view.updateData({ items: [record("A")] });
    emissions[0]!();
    expect(save).not.toHaveBeenCalled();
    expect(host.querySelector("input")!.value).toBe("");
    view.unmount();
    emissions[1]!();
    expect(save).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(2);
  });
  it("isolates matching inner keys under different parent records", () => {
    const nested: UISpec = { schemaVersion: "1.1", root: { type: "Stack", repeat: {
      from: "data.groups", key: "group", template: spec.root,
    } } };
    const host = document.createElement("div");
    const rowA = { group: "left", items: [record("same")] };
    const rowB = { group: "right", items: [record("same")] };
    const view = createUnfol({ components: { Stack, Input, Button }, actions: { save: vi.fn<ActionHandler>() } })
      .mount(host, nested, { data: { groups: [rowA, rowB] } });
    typeQuery(host.querySelector("input")!, "left");
    view.updateData({ groups: [rowB, rowA] });
    expect(Array.from(host.querySelectorAll("input"), field => field.value)).toEqual(["", "left"]);
  });

  it("orders a header against the current first row after replacing row elements", () => {
    const host = document.createElement("div");
    const original: UISpec = { schemaVersion: "1.2", id: "list", root: {
      type: "Stack", children: [{ type: "Heading", props: { text: "Header" } }],
      repeat: { from: "data.items", key: "id", template: { type: "Heading", bind: { text: "item.id" } } },
    } };
    const a = record("A"), b = record("B");
    const view = createUnfol({ components: { Stack, Heading } }).mount(host, original, { data: { items: [a, b] } });
    view.updateData({ items: [b, a] });
    const next = structuredClone(original);
    next.root.repeat!.template.bind = { text: "item.token" };
    view.updateSpec(next);
    expect(view.active).toBe(true);
    expect(Array.from(host.querySelectorAll("h1"), node => node.textContent)).toEqual(["Header", "B-token", "A-token"]);
  });

  it("moves keyed rows and their drafts into a replacement collection container", () => {
    const host = document.body.appendChild(document.createElement("div"));
    const Panel = defineComponent({ acceptsChildren: true, props: { title: { type: "string" } }, mount({ props }) {
      const element = document.createElement("section");
      element.title = String(props.title);
      return { element };
    } });
    const original = { ...spec, schemaVersion: "1.2", id: "editor", root: { ...spec.root, type: "Panel", props: { title: "Before" } } };
    const save = vi.fn();
    const a = record("A"), b = record("B");
    const view = createUnfol({ components: { Panel, Stack, Input, Button }, actions: { save } })
      .mount(host, original, { data: { items: [a, b] } });
    const input = host.querySelector("input")!;
    input.focus();
    typeQuery(input, "draft A");
    input.setSelectionRange(2, 5);
    const next = structuredClone(original);
    next.root.props.title = "After";
    view.updateSpec(next);
    expect(host.querySelector("section")!.title).toBe("After");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5]);
    view.updateData({ items: [b, { ...a, token: "fresh" }] });
    expect(host.querySelectorAll("input")[1]).toBe(input);
    host.querySelectorAll("button")[1]!.click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ id: "A", value: "draft A", token: "fresh" }, view);
  });

  it.each(["remove collection", "replace collection", "remove draft field"])("restores the accepted row after a failed revision: %s", change => {
    const host = document.body.appendChild(document.createElement("div"));
    const Bad = defineComponent({ mount() { throw new Error("Host mount failed"); } });
    const original: UISpec = { schemaVersion: "1.2", id: "editor", root: { type: "Stack", children: [spec.root] } };
    const save = vi.fn();
    const view = createUnfol({ components: { Stack, Input, Button, Bad }, actions: { save } })
      .mount(host, original, { data: { items: [record("A")], other: [record("B")] } });
    const input = host.querySelector("input")!;
    typeQuery(input, "keep my draft");
    const next = structuredClone(original);
    const group = next.root.children![0]!;
    if (change === "remove collection") delete group.repeat;
    else if (change === "replace collection") group.repeat!.from = "data.other";
    else {
      group.repeat!.state = {};
      group.repeat!.template.children = [];
    }
    next.root.children!.push({ type: "Bad" });
    expect(() => view.updateSpec(next)).toThrow("Host mount failed");
    expect(host.querySelector("input")).toBe(input);
    expect(input.value).toBe("keep my draft");
    host.querySelector("button")!.click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ id: "A", value: "keep my draft", token: "A-token" }, view);
    view.updateSpec(original);
    expect(host.querySelectorAll("input")).toHaveLength(1);
    expect(host.querySelector("input")).toBe(input);
  });

  it("disposes incomplete row mounts and retries a failed refresh without dispatching stale events", () => {
    const host = document.createElement("div");
    const emissions: (() => void)[] = [];
    const save = vi.fn();
    let fail = true;
    const Broken = defineComponent({ ...Button, mount({ emit }) {
      emissions.push(() => emit("press"));
      if (fail) throw new Error("mount failed");
      return { element: document.createElement("button") };
    } });
    const single: UISpec = { schemaVersion: "1.1", root: { type: "Stack", repeat: {
      from: "data.items", key: "id", template: { type: "Button", on: { press: { action: "save" } } },
    } } };
    const view = createUnfol({ components: { Stack, Button: Broken }, actions: { save } })
      .mount(host, single, { data: { items: [] } });
    expect(() => view.updateData({ items: [record("A")] })).toThrow("mount failed");
    fail = false;
    view.updateData({});
    emissions[0]!();
    expect(save).not.toHaveBeenCalled();
    emissions[1]!();
    expect(save).toHaveBeenCalledExactlyOnceWith({}, view);
  });

});

it("keeps the accepted revision usable when a newly inserted host component fails to mount", () => {
  let stale: (() => void) | undefined;
  const bad = defineComponent({ events: ["press"], mount({ emit }) {
    stale = () => emit("press");
    throw new Error("Host mount failed");
  } });
  const host = document.body.appendChild(document.createElement("div"));
  const save = vi.fn();
  const original = { ...spec, id: "orders", schemaVersion: "1.2" };
  const view = createUnfol({ components: { Stack, Heading, Input, Button, Table, Bad: bad }, actions: { "orders.search": save } })
    .mount(host, original, { data: { orders: [] } });
  const input = host.querySelector("input")!;
  typeQuery(input, "A-17");
  const revision = structuredClone(original);
  revision.root.children!.push({ type: "Bad", on: { press: { action: "orders.search" } } });
  expect(() => view.updateSpec(revision)).toThrow("Host mount failed");
  stale!();
  expect(save).not.toHaveBeenCalled();
  expect(host.querySelector("input")).toBe(input);
  expect(input.value).toBe("A-17");
  host.querySelector("button")!.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ query: "A-17" }, view);
});

describe("accepted data and action arguments", () => {
  it.each(["view", "row"])("validates a restored draft against later siblings while mounting a %s", scope => {
    const save = vi.fn();
    let rejected: unknown;
    const Restore = defineComponent({ props: { draft: { type: "object", editable: true } }, mount({ props, writeBinding }) {
      const element = document.createElement("input");
      element.value = String((props.draft as { id: string }).id);
      writeBinding("draft", { id: "restored" });
      try { writeBinding("draft", { note: "missing id" }); } catch (error) { rejected = error; }
      return { element };
    } });
    const state = { draft: { id: "initial" } };
    const editor: UISpec["root"] = { type: "Stack", children: [
      { type: "Restore", bind: { draft: "state.draft" } },
      { type: "Button", on: { press: { action: "save", args: { id: { from: "state.draft.id" } } } } },
    ] };
    const root = scope === "view" ? editor : { type: "Stack", repeat: { from: "data.items", key: "id", state, template: editor } };
    const host = document.createElement("div");
    const view = createUnfol({ components: { Stack, Restore, Button }, actions: { save } })
      .mount(host, { schemaVersion: "1.2", state: scope === "view" ? state : {}, root }, { data: { items: [{ id: 1 }] } });
    expect(host.querySelector("input")!.value).toBe("restored");
    expect(String(rejected)).toContain("state.draft.id");
    host.querySelector("button")!.click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ id: "restored" }, view);
  });

  it.each([true, false])("keeps newly restored row inputs and Save in sync (update hook: %s)", hasUpdate => {
    const save = vi.fn();
    const Editor = defineComponent({ props: { value: { type: "string", editable: true }, id: { type: "string" } },
      mount({ props, writeBinding }) {
        const element = document.createElement("input");
        element.value = String(props.value);
        writeBinding("value", `restored ${props.id}`);
        element.oninput = () => writeBinding("value", element.value);
        return { element, update: hasUpdate ? next => { element.value = String(next.value); } : undefined };
      } });
    const host = document.createElement("div");
    const view = createUnfol({ components: { Stack, Editor, Button }, actions: { save } }).mount(host, {
      schemaVersion: "1.2", root: { type: "Stack", repeat: { from: "data.items", key: "id", state: { draft: "" },
        template: { type: "Stack", children: [
          { type: "Editor", bind: { value: "state.draft", id: "item.id" } },
          { type: "Button", on: { press: { action: "save", args: { draft: { from: "state.draft" } } } } },
        ] } } },
    }, { data: { items: [{ id: "A" }] } });
    const input = host.querySelector("input")!;
    expect(input.value).toBe("restored A");
    view.updateData({ items: [{ id: "A" }, { id: "B" }] });
    expect([...host.querySelectorAll("input")].map(input => input.value)).toEqual(["restored A", "restored B"]);
    input.value = "edited A";
    input.dispatchEvent(new Event("input"));
    expect(host.querySelector("input")!.value).toBe("edited A");
    for (const button of host.querySelectorAll("button")) button.click();
    expect(save.mock.calls.map(([args]) => args.draft)).toEqual(["edited A", "restored B"]);
  });

  it.each(["1.0", "1.1"])("preserves nonenumerable host metadata, symbol methods and Error.cause in schema %s", schemaVersion => {
    class Ticket { #id = "A"; id() { return this.#id; } }
    const cause = new Ticket();
    const error = Object.assign(new Error("Save failed", { cause }), { code: "E_SAVE" });
    const handle = Object.defineProperty({ *[Symbol.iterator]() { yield "ok"; } }, "hidden", { value: "secret" });
    const save = vi.fn();
    const view = createUnfol({ components: { Button }, actions: { save } }).mount(document.createElement("div"), {
      schemaVersion, root: { type: "Button", on: { press: { action: "save", args: { bag: { from: "data.bag" } } } } },
    }, { data: { bag: { handle, error, id: "accepted" } } });
    (view.element as HTMLButtonElement).click();
    const bag = save.mock.calls[0]![0].bag;
    expect(bag.handle.hidden).toBe("secret");
    expect([...bag.handle]).toEqual(["ok"]);
    expect(bag.error.code).toBe("E_SAVE");
    expect(bag.error.cause.id()).toBe("A");
  });

  it("rejects shared memory at each schema 1.2 input boundary and preserves the last draft", () => {
    const shared = new SharedArrayBuffer(4);
    const nested = new Map([[{ buffer: new DataView(shared) }, new Set([new Uint8Array(shared)])]]);
    let write!: (draft: unknown) => void;
    const Editor = defineComponent({ props: { draft: { type: "object", editable: true } }, events: ["save"],
      mount({ props, writeBinding, emit }) {
        const element = document.createElement("button");
        element.textContent = String((props.draft as { id: string }).id);
        element.onclick = () => emit("save");
        write = value => writeBinding("draft", value);
        return { element };
      } });
    const save = vi.fn();
    const runtime = createUnfol({ components: { Editor }, actions: { save } });
    const host = document.createElement("div");
    const input = { schemaVersion: "1.2", state: { draft: { id: "accepted" } }, root: { type: "Editor",
      bind: { draft: "state.draft" }, on: { save: { action: "save", args: { draft: { from: "state.draft" } } } } } };
    const view = runtime.mount(host, input);
    for (const value of [shared, new Uint8Array(shared), nested, new Error("wrapped", { cause: shared })]) {
      expect(() => runtime.mount(host, input, { state: { draft: value } })).toThrow(/shared memory/);
      expect(() => runtime.mount(host, input, { data: { value } })).toThrow(/shared memory/);
      expect(() => view.updateData({ value })).toThrow(/shared memory/);
      expect(() => write(value)).toThrow(/shared memory/);
    }
    const button = host.querySelector("button")!;
    expect(button.textContent).toBe("accepted");
    button.click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ draft: { id: "accepted" } }, view);
  });

  function mountOrder(order: { id?: string; label: string | null }) {
    const save = vi.fn();
    const host = document.createElement("div");
    const view = createUnfol({ components: { Button }, actions: { save } }).mount(host, {
      schemaVersion: "1.2", id: "order", root: {
        type: "Button", bind: { text: "data.order.label" },
        on: { press: { action: "save", args: { id: { from: "data.order.id" } } } },
      },
    }, { data: { order } });
    return { view, button: host.querySelector("button")!, save };
  }

  it("preserves the active view when a mounting editor invalidates a later prop", () => {
    const accepted = mountOrder({ id: "accepted", label: "Save" });
    const Restore = defineComponent({ props: { draft: { type: "object", editable: true } }, mount({ writeBinding }) {
      writeBinding("draft", { title: 42 });
      return { element: document.createElement("input") };
    } });
    const runtime = createUnfol({ components: { Stack, Restore, Heading } });
    expect(() => runtime.mount(accepted.button.parentElement!, {
      schemaVersion: "1.2", state: { draft: { title: "Initial" } }, root: { type: "Stack", children: [
        { type: "Restore", bind: { draft: "state.draft" } },
        { type: "Heading", bind: { text: "state.draft.title" } },
      ] },
    })).toThrow(/state.draft.title/);
    expect(accepted.view.active).toBe(true);
    accepted.button.click();
    expect(accepted.save).toHaveBeenCalledExactlyOnceWith({ id: "accepted" }, accepted.view);
  });

  it("isolates the accepted record from a reused object even if its patch is rejected", () => {
    const order: { id: string; label: string | null } = { id: "A", label: "Save A" };
    const { view, button, save } = mountOrder(order);
    for (const id of ["B", "C"]) {
      const previous = order.id;
      order.id = id;
      order.label = null;
      expect(() => view.updateData({ order })).toThrow(/data.order.label/);
      expect(button.textContent).toBe(`Save ${previous}`);
      button.click();
      expect(save).toHaveBeenLastCalledWith({ id: previous }, view);
      order.label = `Save ${id}`;
      view.updateData({ order });
      expect(button.textContent).toBe(order.label);
      button.click();
      expect(save).toHaveBeenLastCalledWith({ id }, view);
    }
  });

  it("rejects a patch that removes a route used only by an action", () => {
    const { view, button, save } = mountOrder({ id: "A", label: "Save A" });
    expect(() => view.updateData({ order: { label: "Save B" } })).toThrow(/data.order.id/);
    expect(button.textContent).toBe("Save A");
    button.click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ id: "A" }, view);
  });

  it("distinguishes an explicitly undefined nested argument from a missing field during updates", () => {
    const { view, button, save } = mountOrder({ id: "initial", label: "Save" });
    view.updateData({ order: { id: undefined, label: "Optional" } });
    expect(() => view.updateData({ order: { label: "Missing" } })).toThrow(/data.order.id/);
    button.click();
    expect(save.mock.calls[0]?.[0]).toStrictEqual({ id: undefined });
    expect(button.textContent).toBe("Optional");
  });

  it("keeps object props and action payloads separate from the accepted data", () => {
    const orders: string[] = [];
    const Order = defineComponent({ events: ["press"], props: { order: { type: "object" } }, mount({ props, emit }) {
      const element = document.createElement("button");
      const record = props.order as { id: string };
      element.textContent = record.id;
      record.id = "changed by component";
      element.onclick = () => emit("press");
      return { element };
    } });
    const host = document.createElement("div");
    createUnfol({ components: { Order }, actions: { save({ order }) {
      const record = order as { id: string };
      orders.push(record.id);
      record.id = "changed by handler";
    } } }).mount(host, { schemaVersion: "1.2", root: { type: "Order", bind: { order: "data.order" },
      on: { press: { action: "save", args: { order: { from: "data.order" } } } } } }, { data: { order: { id: "A" } } });
    const button = host.querySelector("button")!;
    button.click();
    button.click();
    expect(button.textContent).toBe("A");
    expect(orders).toEqual(["A", "A"]);
  });

  it.each(["1.0", "1.1"])("preserves opaque host data in schema %s", schemaVersion => {
    const run = vi.fn();
    const tools = { run };
    const host = document.createElement("div");
    createUnfol({ components: { Button }, actions: { invoke({ tool }) { (tool as typeof tools).run(); } } })
      .mount(host, { schemaVersion, root: { type: "Button",
        on: { press: { action: "invoke", args: { tool: { from: "data.tool" } } } } } }, { data: { tool: tools } });
    host.querySelector("button")!.click();
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.contexts[0]).toBe(tools);
  });

  it.each(["1.0", "1.1"])("preserves nested class instances passed to a schema %s action", schemaVersion => {
    class Ticket { #id = "A"; id() { return this.#id; } }
    const ticket = new Ticket();
    const tickets = [new Map([["pending", new Set([ticket])]])];
    const save = vi.fn();
    const view = createUnfol({ components: { Button }, actions: { save } }).mount(document.createElement("div"), {
      schemaVersion, root: { type: "Button", on: { press: { action: "save", args: { tickets: { from: "data.tickets" } } } } },
    }, { data: { tickets } });
    (view.element as HTMLButtonElement).click();
    const received = [...save.mock.calls[0]![0].tickets[0].get("pending")][0];
    expect(received).toBe(ticket);
    expect(received.id()).toBe("A");
  });

  it.each(["1.0", "1.1"])("keeps ordinary schema %s data isolated after rejecting a patch", schemaVersion => {
    const order = { id: "accepted" };
    const save = vi.fn();
    const view = createUnfol({ components: { Button }, actions: { save } }).mount(document.createElement("div"), {
      schemaVersion, root: { type: "Button", bind: { text: "data.label" },
        on: { press: { action: "save", args: { order: { from: "data.order" } } } } },
    }, { data: { order, label: "Save" } });
    order.id = "rejected";
    expect(() => view.updateData({ order, label: null })).toThrow(/data.label/);
    (view.element as HTMLButtonElement).click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ order: { id: "accepted" } }, view);
  });
});

it.each(["updateData", "updateSpec", "unmount"])("guards the whole view against %s while a keyed row is updating", operation => {
  let view: View;
  let edit!: (value: string) => void;
  let reenter = true;
  const Field = defineComponent({ props: { value: { type: "string", editable: true } }, mount({ writeBinding }) {
    const element = document.createElement("input");
    edit = value => writeBinding("value", value);
    return { element, update(props) {
      if (reenter) {
        if (operation === "updateData") view.updateData({ rows: [] });
        if (operation === "updateSpec") view.updateSpec(spec);
        if (operation === "unmount") view.unmount();
      }
      element.value = String(props.value);
    } };
  } });
  const host = document.createElement("div");
  const spec: UISpec = {
    schemaVersion: "1.2", id: "rows", root: { type: "Stack", repeat: {
      from: "data.rows", key: "id", state: { value: "" }, template: { type: "Field", bind: { value: "state.value" } },
    } },
  };
  view = createUnfol({ components: { Stack, Field } }).mount(host, spec, { data: { rows: [{ id: 1 }] } });
  const original = host.querySelector("input")!;
  expect(() => edit("draft")).toThrow(/during a component update/);
  expect(host.querySelector("input")).toBe(original);
  reenter = false;
  edit("draft");
  expect(original.value).toBe("draft");
  view.updateData({ rows: [] });
  expect(host.querySelector("input")).toBeNull();
});

it("keeps a mount-only host and its Save action in sync across a failed data patch and retry", () => {
  const save = vi.fn();
  const retire = vi.fn();
  let fail = true;
  const Panel = defineComponent({
    acceptsChildren: true, props: { order: { type: "string" } }, events: ["save"],
    mount({ props, emit }) {
      if (props.order === "B" && fail) throw new Error("Panel unavailable");
      const element = document.createElement("section");
      const button = document.createElement("button");
      button.textContent = `Save ${props.order}`;
      button.onclick = () => emit("save");
      element.append(button);
      return { element, unmount: retire };
    },
  });
  const host = document.body.appendChild(document.createElement("div"));
  const view = createUnfol({ components: { Panel, Input }, actions: { save } }).mount(host, {
    schemaVersion: "1.2", id: "editor", state: { draft: "" }, root: {
      type: "Panel", bind: { order: "data.order" },
      on: { save: { action: "save", args: { order: { from: "data.order" }, draft: { from: "state.draft" } } } },
      children: [{ type: "Input", bind: { value: "state.draft" } }],
    },
  }, { data: { order: "A" } });
  const staleButton = host.querySelector("button")!;
  const input = host.querySelector("input")!;
  typeQuery(input, "keep draft");
  input.focus();
  expect(() => view.updateData({ order: "B" })).toThrow("Panel unavailable");
  expect(staleButton.textContent).toBe("Save A");
  staleButton.click();
  expect(save).not.toHaveBeenCalled();
  fail = false;
  view.updateData({});
  expect(view.element).toBe(host.firstElementChild);
  expect(host.querySelector("input")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(retire).toHaveBeenCalledTimes(1);
  staleButton.click();
  expect(save).not.toHaveBeenCalled();
  const current = host.querySelector("button")!;
  expect(current.textContent).toBe("Save B");
  current.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ order: "B", draft: "keep draft" }, view);
  view.updateData({ order: "C" });
  const latest = host.querySelector("button")!;
  expect(latest.textContent).toBe("Save C");
  latest.click();
  expect(save).toHaveBeenLastCalledWith({ order: "C", draft: "keep draft" }, view);
});

it("retries a confirmed action status after its render fails", async () => {
  let fail = true;
  let rejected = 0;
  const Status = defineComponent({ props: { text: { type: "string" } }, mount({ props }) {
    const element = document.createElement("output");
    const update = (next: Record<string, unknown>) => {
      if (fail && next.text === "success") {
        rejected++;
        throw new Error("Success render failed");
      }
      element.textContent = String(next.text);
    };
    update(props);
    return { element, update };
  } });
  const save = vi.fn(async () => {});
  const host = document.body.appendChild(document.createElement("div"));
  const view = createUnfol({ components: { Stack, Button, Status }, actions: { save } }).mount(host, {
    schemaVersion: "1.2", state: { saving: "idle" }, root: { type: "Stack", children: [
      { id: "status", type: "Status", bind: { text: "state.saving" } },
      { id: "save", type: "Button", props: { text: "Save" }, on: { press: { action: "save", status: "saving" } } },
    ] },
  });
  host.querySelector("button")!.click();
  await vi.waitFor(() => expect(rejected).toBe(2));
  expect(host.querySelector("output")!.textContent).toBe("pending");
  fail = false;
  view.updateData({});
  expect(host.querySelector("output")!.textContent).toBe("success");
});

it("recovers a confirmed action status after one failed success paint", async () => {
  let fail = true;
  const Status = defineComponent({ props: { text: { type: "string" } }, mount({ props }) {
    const element = document.createElement("output");
    const update = (next: Record<string, unknown>) => {
      if (fail && next.text === "success") {
        fail = false;
        throw new Error("One-time success render failure");
      }
      element.textContent = String(next.text);
    };
    update(props);
    return { element, update };
  } });
  const host = document.body.appendChild(document.createElement("div"));
  createUnfol({ components: { Stack, Button, Status }, actions: { save: vi.fn(async () => {}) } }).mount(host, {
    schemaVersion: "1.2", state: { saving: "idle" }, root: { type: "Stack", children: [
      { id: "status", type: "Status", bind: { text: "state.saving" } },
      { id: "save", type: "Button", props: { text: "Save" }, on: { press: { action: "save", status: "saving" } } },
    ] },
  });
  host.querySelector("button")!.click();
  await vi.waitFor(() => expect(host.querySelector("output")!.textContent).toBe("success"));
});

it("preserves the caret while typing into a mount-only input", () => {
  const Field = defineComponent({ props: { value: { type: "string", editable: true } }, mount({ props, writeBinding }) {
    const element = document.createElement("input");
    element.value = String(props.value);
    element.oninput = () => writeBinding("value", element.value);
    return { element };
  } });
  const host = document.body.appendChild(document.createElement("div"));
  createUnfol({ components: { Field } }).mount(host, {
    schemaVersion: "1.2", id: "editor", state: { draft: "ac" }, root: { type: "Field", bind: { value: "state.draft" } },
  });
  const original = host.querySelector("input")!;
  original.focus();
  original.value = "abc";
  original.setSelectionRange(2, 2);
  original.dispatchEvent(new Event("input"));
  const current = host.querySelector("input")!;
  expect(current).not.toBe(original);
  expect(document.activeElement).toBe(current);
  expect(current.value).toBe("abc");
  expect([current.selectionStart, current.selectionEnd]).toEqual([2, 2]);
});

it.each(["", "Shared name"])("leaves focus unset for ambiguous replacement controls (%j)", label => {
  const group = document.body.appendChild(document.createElement("div"));
  const field = document.createElement("input");
  if (label) field.setAttribute("aria-label", label);
  group.append(field);
  field.focus();
  const restore = captureFocus(group, true);
  const replacement = document.createElement("div");
  replacement.append(field.cloneNode(), field.cloneNode());
  group.replaceWith(replacement);
  restore(replacement);
  expect(replacement.contains(document.activeElement)).toBe(false);
});

it("restores the same labeled control after a spec revision retires its composite host", () => {
  const Field = defineComponent({ props: { expanded: { type: "boolean" } }, mount({ props }) {
    const element = document.createElement("div");
    for (const name of props.expanded ? ["Reason", "Note"] : ["Note"]) {
      const input = document.createElement("input");
      input.setAttribute("aria-label", name);
      input.value = "draft";
      element.append(input);
    }
    return { element };
  } });
  const spec = (expanded: boolean) => ({ schemaVersion: "1.2", id: "form", root: {
    type: "Stack", children: [{ type: "Field", id: "editor", props: { expanded } }],
  } });
  const host = document.body.appendChild(document.createElement("main"));
  const view = createUnfol({ components: { Stack, Field } }).mount(host, spec(false));
  const note = host.querySelector("input")!;
  note.focus();
  note.setSelectionRange(1, 3);
  view.updateSpec(spec(true));
  const current = host.querySelector<HTMLInputElement>('[aria-label="Note"]')!;
  expect(current).not.toBe(note);
  expect(document.activeElement).toBe(current);
  expect([current.selectionStart, current.selectionEnd]).toEqual([1, 3]);
});

it("refreshes a mount-only array binding even when the array is reused and the retired host throws", () => {
  const error = new Error("Cleanup failed");
  const onCleanupError = vi.fn();
  const save = vi.fn();
  const List = defineComponent({ props: { items: { type: "array" } }, events: ["save"], mount({ props, emit }) {
    const element = document.createElement("button");
    element.textContent = (props.items as string[]).join(", ");
    element.onclick = () => emit("save");
    return { element, unmount() { throw error; } };
  } });
  const items = ["A"];
  const host = document.createElement("div");
  const view = createUnfol({ components: { List }, actions: { save } }, { onCleanupError }).mount(host, {
    schemaVersion: "1.2", id: "list", root: { type: "List", bind: { items: "data.items" },
      on: { save: { action: "save", args: { items: { from: "data.items" } } } } },
  }, { data: { items } });
  items.push("B");
  view.updateData({ items });
  expect(host.textContent).toBe("A, B");
  expect(onCleanupError).toHaveBeenCalledExactlyOnceWith(error, { view, revision: "committed" });
  host.querySelector("button")!.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ items: ["A", "B"] }, view);
});

it.each([1, 2])("keeps actions synchronized with the visible data across %i failed renders", failures => {
  const host = document.createElement("div");
  const save = vi.fn();
  const Label = defineComponent({ ...Heading, mount(context) {
    const { element } = Heading.mount(context);
    return { element, update(props) {
      if (props.text === "B" && failures > 0) { failures--; throw new Error("Render failed"); }
      element.textContent = String(props.text);
    } };
  } });
  const original: UISpec = { schemaVersion: "1.2", id: "orders", root: { type: "Stack", children: [
    { type: "Label", bind: { text: "data.order" } },
    { type: "Button", on: { press: { action: "save", args: { order: { from: "data.order" } } } } },
  ] } };
  const view = createUnfol({ components: { Stack, Label, Button }, actions: { save } }).mount(host, original, { data: { order: "A" } });
  const button = host.querySelector("button")!;
  expect(() => view.updateData({ order: "B" })).toThrow("Render failed");
  button.click();
  expect(save).not.toHaveBeenCalled();
  if (failures) {
    expect(() => view.updateSpec(structuredClone(original))).toThrow("Render failed");
    expect(host.querySelector("h1")!.textContent).toBe("A");
    button.click();
    expect(save).not.toHaveBeenCalled();
  }
  view.updateSpec(structuredClone(original));
  expect(host.querySelector("h1")!.textContent).toBe("B");
  button.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ order: "B" }, view);
});

describe("revision cleanup errors", () => {
  const cleanupError = new Error("Cleanup failed");
  const Temporary = defineComponent({ mount() {
    return { element: document.createElement("aside"), unmount() { throw cleanupError; } };
  } });
  const Broken = defineComponent({ mount() { throw new Error("New component failed"); } });
  const original = { ...spec, schemaVersion: "1.2" };
  function mount(initial = original) {
    const onCleanupError = vi.fn(), save = vi.fn();
    const host = document.body.appendChild(document.createElement("div"));
    const view = createUnfol({ components: { Stack, Heading, Input, Button, Table, Temporary, Broken },
      actions: { "orders.search": save } }, { onCleanupError }).mount(host, initial, { data: { orders: [] } });
    return { view, host, onCleanupError, save };
  }

  it.each([false, true])("keeps the accepted form when disposing a rejected subtree throws (nested: %s)", nested => {
    const { view, host, onCleanupError, save } = mount();
    const input = host.querySelector("input")!;
    typeQuery(input, "draft");
    const next = structuredClone(original);
    const additions = [{ type: "Temporary" }, { type: "Broken" }];
    next.root.children!.push(...(nested ? [{ type: "Stack", children: additions }] : additions));
    expect(() => view.updateSpec(next)).toThrow("New component failed");
    expect(onCleanupError).toHaveBeenCalledExactlyOnceWith(cleanupError, { view, revision: "rejected" });
    expect(view.active).toBe(true);
    expect(host.querySelector("aside")).toBeNull();
    expect(host.querySelector("input")).toBe(input);
    expect(input.value).toBe("draft");
    host.querySelector("button")!.click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ query: "draft" }, view);
  });

  it("reports a retired component's failure separately after accepting the new revision", () => {
    const initial = structuredClone(original);
    initial.root.children!.push({ type: "Temporary" });
    const { view, host, onCleanupError, save } = mount(initial);
    view.updateSpec(original);
    expect(onCleanupError).toHaveBeenCalledExactlyOnceWith(cleanupError, { view, revision: "committed" });
    expect(host.querySelector("aside")).toBeNull();
    typeQuery(host.querySelector("input")!, "new value");
    host.querySelector("button")!.click();
    expect(save).toHaveBeenCalledExactlyOnceWith({ query: "new value" }, view);
    view.updateSpec(structuredClone(original));
    expect(onCleanupError).toHaveBeenCalledTimes(1);
  });
});

it("migrates defaults inside a cyclic draft without mutating its accepted aliases", () => {
  type Draft = { text: string; obsolete?: number; added?: boolean; self?: Draft; alias?: string[]; labels: string[] };
  const initial: Draft = { text: "initial", obsolete: 1, labels: ["initial"] };
  initial.self = initial;
  const current = structuredClone({ draft: initial, same: initial });
  current.draft.text = "edited";
  current.draft.labels.push("edited");
  const next = structuredClone(initial);
  delete next.obsolete;
  next.added = true;
  next.alias = next.labels;
  const result = revisionState({ draft: next, same: next }, current, { draft: initial, same: initial });
  const draft = result.draft as Draft;
  expect(draft).toBe(result.same);
  expect(draft.self).toBe(draft);
  expect(draft.alias).toBe(draft.labels);
  expect(draft.labels).toEqual(["initial", "edited"]);
  expect(draft.text).toBe("edited");
  expect(draft.added).toBe(true);
  expect(draft).not.toHaveProperty("obsolete");
  expect(current.draft.obsolete).toBe(1);
  expect(current.draft).not.toHaveProperty("added");
  expect(current.same.self).toBe(current.draft);
});

it("rejects conflicting defaults even when one matches the current value", () => {
  const prior = { id: "A" };
  const draft = { ...prior, method: "delivery" };
  const current = { shipping: draft, billing: draft };
  const next = { shipping: { ...draft }, billing: { ...draft, method: "pickup" } };
  expect(() => revisionState(next, current, { shipping: prior, billing: prior }))
    .toThrow('Conflicting changes to shared state field "method"');
  expect(current).toEqual({ shipping: { id: "A", method: "delivery" }, billing: { id: "A", method: "delivery" } });
  expect(current.shipping).toBe(current.billing);
});

it("removes a field when every route to the shared draft omits it", () => {
  const initial = { id: "A", method: "standard" };
  const draft = { ...initial, method: "express" };
  const next = { shipping: { id: "A" }, billing: { id: "A" } };
  const current = { shipping: draft, billing: draft };
  const result = revisionState(next, current, { shipping: initial, billing: initial });
  expect(result.shipping).toEqual(next.shipping);
  expect(result.shipping).toBe(result.billing);
  expect(current.billing.method).toBe("express");
});

it("resets a record draft when a revision changes the record ID", () => {
  const previous = { order: { id: "A", draft: "" } };
  const current = { order: { id: "A", draft: "draft for A" } };
  const next = { order: { id: "B", draft: "" } };
  const result = revisionState(next, current, previous);
  expect(result.order).toEqual({ id: "B", draft: "" });
  expect(result.order).not.toBe(current.order);
  expect(current.order.draft).toBe("draft for A");
});

it("keeps a local selection when the revision retains the default record ID", () => {
  const previous = { order: { id: "A", draft: "" } };
  const current = { order: { id: "B", draft: "draft for B" } };
  const result = revisionState({ order: { id: "A", draft: "" } }, current, previous);
  expect(result.order).toBe(current.order);
  expect(result.order).toEqual({ id: "B", draft: "draft for B" });
});

it.each(["removal", "type change"])("accepts a field %s when the retained collection agrees", change => {
  const original = { id: "A", method: "standard" };
  const edited = { ...original, method: "express" };
  const next = change === "removal" ? { id: "A" } : { id: "A", method: null };
  const result = revisionState({ selected: next, rows: [next] }, { selected: edited, rows: [edited] },
    { selected: original, rows: [original] });
  expect(result.selected).toEqual(next);
  expect(result.rows).toEqual([next]);
  expect((result.rows as typeof next[])[0]).toBe(result.selected);
  expect(edited.method).toBe("express");
});

it.each([false, true])("migrates an explicitly shared unkeyed record without changing its neighbors (reversed: %s)", reverse => {
  const selected = { method: "standard" };
  const other = { method: "pickup" };
  const previous = { selected, rows: [selected, other] };
  const current = structuredClone(previous);
  current.selected.method = "express";
  const proposed = { method: null };
  const rows = reverse ? [other, proposed] : [proposed, other];
  const result = revisionState({ rows, selected: proposed }, current, previous);
  expect(result.rows).toEqual([{ method: null }, other]);
  expect((result.rows as unknown[])[0]).toBe(result.selected);
});

it("protects a shared field declared through nested unkeyed collections", () => {
  const selected = { method: "standard" };
  const previous = { selected, rows: [new Map([[{}, selected]])] };
  const current = structuredClone(previous);
  current.selected.method = "express";
  const proposed = { selected: { method: null }, rows: [new Map([[{}, { ...selected }]])] };
  expect(() => revisionState(proposed, current, previous)).toThrow('Conflicting changes to shared state field "method"');
  expect(current.rows[0]!.values().next().value).toBe(current.selected);
  expect(current.selected.method).toBe("express");
});

it("accepts a field change when the unkeyed declaration belongs to a different draft", () => {
  const selected = { id: "A", method: "standard" };
  const other = { method: "pickup" };
  const previous = { selected, other, rows: [selected, selected, other] };
  const current = structuredClone(previous);
  current.selected.method = "express";
  const next = { selected: { id: "A", method: null }, other, rows: [null, other] };
  const result = revisionState(next, current, previous);
  expect(result.selected).toEqual(next.selected);
  expect(result.rows).toEqual([result.selected, result.selected, result.other]);
  expect((result.rows as unknown[])[2]).toBe(result.other);
});

it("keeps the edited default on an explicit alias even when older unkeyed declarations are ambiguous", () => {
  const row = { method: "standard" };
  const other = { method: "pickup" };
  const previous = { selected: {}, rows: [row, other] };
  const draft = { method: "express" };
  const current = { selected: draft, rows: [draft, other] };
  const proposed = { selected: row, rows: [other, row] };
  const result = revisionState(proposed, current, previous);
  expect(result.selected).toEqual(draft);
  expect((result.rows as unknown[])[0]).toBe(result.selected);
});

it("rejects a new default that disagrees with a retained shared field", () => {
  const shipping = { id: "A" };
  const billing = { id: "A", method: "standard" };
  const draft = { id: "A", method: "express" };
  const current = { shipping: draft, billing: draft };
  const next = { shipping: { id: "A", method: "pickup" }, billing };
  expect(() => revisionState(next, current, { shipping, billing }))
    .toThrow('Conflicting changes to shared state field "method"');
  expect(current.shipping).toBe(current.billing);
  expect(current.billing.method).toBe("express");
});

it("accepts two default references that resolve to the same retained draft", () => {
  const draft = { id: "A" };
  const recipient = { id: "B", name: "default" };
  const previous = { shipping: draft, billing: draft, primary: recipient, secondary: recipient };
  const current = structuredClone(previous);
  current.primary.name = "edited";
  const primary = { ...recipient };
  const secondary = { ...recipient };
  const next = { shipping: { ...draft, recipient: primary }, billing: { ...draft, recipient: secondary }, primary, secondary };
  const result = revisionState(next, current, previous);
  expect(result.shipping).toBe(result.billing);
  expect((result.shipping as typeof next.shipping).recipient).toBe(result.primary);
  expect(result.primary).toBe(result.secondary);
  expect(result.primary).toEqual({ id: "B", name: "edited" });
});

it.each(["root", "row"])("stages restoration from an inserted editor and rolls back failed final renders in a %s", scope => {
  const host = document.createElement("div");
  const save = vi.fn();
  let reject = true;
  const Restore = defineComponent({ props: { text: { type: "string", editable: true } }, mount({ props, writeBinding }) {
    const element = document.createElement("input");
    element.value = String(props.text);
    writeBinding("text", "restored");
    return { element };
  } });
  const Preview = defineComponent({ props: { text: { type: "string" } }, mount({ props }) {
    const element = document.createElement("output");
    element.textContent = String(props.text);
    return { element, update(next) {
      element.textContent = String(next.text);
      if (reject && next.text === "restored") throw new Error("Preview unavailable");
    } };
  } });
  const state = { form: { text: "initial" } };
  function spec(insert: boolean): UISpec {
    const editor: UISpec["root"] = { type: "Stack", children: [
      { type: "Preview", bind: { text: "state.form.text" } },
      { type: "Button", on: { press: { action: "save", args: { text: { from: "state.form.text" } } } } },
    ] };
    if (insert) editor.children!.push({ type: "Restore", bind: { text: "state.form.text" } });
    return scope === "root" ? { schemaVersion: "1.2", id: "form", root: editor, state } :
      { schemaVersion: "1.2", id: "form", root: { type: "Stack", repeat: { from: "data.rows", key: "id", state, template: editor } } };
  }
  const view = createUnfol({ components: { Stack, Preview, Restore, Button }, actions: { save } })
    .mount(host, spec(false), { data: { rows: [{ id: 1 }] } });
  const button = host.querySelector("button")!;
  expect(() => view.updateSpec(spec(true))).toThrow("Preview unavailable");
  expect(host.querySelector("input")).toBeNull();
  expect(host.querySelector("output")!.textContent).toBe("initial");
  button.click();
  expect(save).toHaveBeenLastCalledWith({ text: "initial" }, view);
  reject = false;
  view.updateSpec(spec(true));
  expect(host.querySelector("input")!.value).toBe("restored");
  expect(host.querySelector("output")!.textContent).toBe("restored");
  button.click();
  expect(save).toHaveBeenLastCalledWith({ text: "restored" }, view);
});

it("refreshes just the edited nested field and its ancestor consumer in a 1,000-field form", () => {
  const keys = Array.from({ length: 1000 }, (_, i) => `f${i}`);
  const counts = new Map<string, number>();
  const record = vi.fn();
  const Edit = defineComponent({ props: { name: { type: "string" }, value: { type: "string", editable: true } },
    mount({ props, writeBinding }) {
      const element = document.createElement("input");
      const name = String(props.name);
      element.value = String(props.value);
      writeBinding("value", name);
      element.oninput = () => writeBinding("value", element.value);
      return { element, update(next) { counts.set(name, (counts.get(name) ?? 0) + 1); element.value = String(next.value); } };
    } });
  const Whole = defineComponent({ props: { form: { type: "object" } }, mount() {
    return { element: document.createElement("output"), update: record };
  } });
  const host = document.createElement("div");
  const metadata = { self: null as unknown };
  metadata.self = metadata;
  createUnfol({ components: { Stack, Edit, Whole } }).mount(host, { schemaVersion: "1.2",
    state: { form: Object.fromEntries(keys.map(key => [key, ""])) }, root: { type: "Stack", children: [
      { type: "Whole", bind: { form: "state.form" } },
      ...keys.map(name => ({ type: "Edit", props: { name }, bind: { value: `state.form.${name}` } })),
    ] } }, { state: { metadata } });
  expect(counts.size).toBe(keys.length);
  expect([...counts.values()].every(count => count === 1)).toBe(true);
  counts.clear(); record.mockClear();
  const input = host.querySelectorAll("input")[50]!;
  input.value = "edited";
  input.dispatchEvent(new Event("input"));
  expect([...counts]).toEqual([["f50", 1]]);
  expect(record).toHaveBeenCalledTimes(1);
  expect(record.mock.calls[0]![0].form.f50).toBe("edited");
});

it.each(["1.0", "1.1"])("preserves backing stores, offsets and lengths of legacy binary arguments in %s", schemaVersion => {
  const buffer = new ArrayBuffer(12);
  const bytes = new Uint8Array(buffer, 4, 4);
  bytes[0] = 3;
  const data = { packet: { buffer, bytes, views: new Map([["data", new DataView(buffer, 4, 2)]]) } };
  const save = vi.fn();
  const view = createUnfol({ components: { Button }, actions: { save } }).mount(document.createElement("div"), {
    schemaVersion, root: { type: "Button", on: { press: { action: "save", args: { packet: { from: "data.packet" } } } } },
  }, { data });
  (view.element as HTMLButtonElement).click();
  const packet = save.mock.calls[0]![0].packet as typeof data.packet;
  const dv = packet.views.get("data")!;
  expect([packet.bytes.byteOffset, packet.bytes.length, dv.byteOffset, dv.byteLength]).toEqual([4, 4, 4, 2]);
  expect(dv.buffer).toBe(packet.buffer);
  expect(packet.bytes.buffer).toBe(packet.buffer);
  dv.setUint8(0, 9);
  expect(packet.bytes[0]).toBe(9);
  expect(bytes[0]).toBe(3);
});

it("reconnects aliases inside new arrays, maps, sets and cycles without modifying the defaults", () => {
  const draft = { text: "default" };
  const current = { draft: { text: "edited" } };
  const added = { map: new Map([[draft, new Set([draft])]]), list: [draft], self: null as unknown };
  added.self = added;
  const migrated = revisionState({ draft, added }, current, { draft });
  const result = migrated.added as typeof added;
  expect(result.list[0]).toBe(migrated.draft);
  expect([...result.map.keys()][0]).toBe(migrated.draft);
  expect([...result.map.values()][0]!.has(migrated.draft as typeof draft)).toBe(true);
  expect(result.self).toBe(result);
  expect(added.list[0]).toBe(draft);
  expect(current).not.toHaveProperty("added");
});

it("preserves a new reference to a record already retained inside a collection", () => {
  const record = { id: "row", details: { text: "initial" } };
  const previous = { rows: [record] };
  const current = structuredClone(previous);
  current.rows[0]!.details.text = "edited";
  const state = revisionState({ ...previous, summary: { selected: record.details } }, current, previous);
  expect((state.summary as { selected: unknown }).selected).toBe((state.rows as typeof previous.rows)[0]!.details);
  expect((state.summary as { selected: { text: string } }).selected.text).toBe("edited");
});

it("validates an inserted editor against the proposed actions when an old action is removed", () => {
  const save = vi.fn();
  const Restore = defineComponent({ props: { form: { type: "object", editable: true } }, mount({ writeBinding }) {
    writeBinding("form", { label: "restored" });
    return { element: document.createElement("input") };
  } });
  const host = document.createElement("div");
  const original: UISpec = { id: "form", schemaVersion: "1.2", state: { form: { id: "old" } }, root: {
    type: "Stack", children: [{ id: "old", type: "Button", on: { press: { action: "save", args: { id: { from: "state.form.id" } } } } }],
  } };
  const view = createUnfol({ components: { Stack, Button, Restore }, actions: { save } }).mount(host, original);
  view.updateSpec({ ...original, root: { type: "Stack", children: [
    { type: "Restore", bind: { form: "state.form" } },
    { id: "new", type: "Button", on: { press: { action: "save", args: { form: { from: "state.form" } } } } },
  ] } });
  host.querySelector("button")!.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ form: { label: "restored" } }, view);
});

it("never links an ambiguous collection reference to the record at its former position", () => {
  for (const orders of [[{ id: "B" }], [{ id: "A", name: "one" }, { id: "A", name: "two" }], [{ name: "unkeyed" }]]) {
    const a = { id: "A", name: "selected" };
    const previous = { orders: [a, { id: "B" }] };
    const result = revisionState({ ...previous, summary: { selected: a } }, { orders }, previous);
    const selected = (result.summary as { selected: typeof a }).selected;
    expect(selected).toEqual(a);
    expect((result.orders as unknown[]).includes(selected)).toBe(false);
  }
});

it.each(["root", "row"])("keeps the accepted %s mounted after a later initializer invalidates a preview", scope => {
  const host = document.createElement("div");
  const save = vi.fn();
  const paints: unknown[] = [];
  let reject = true;
  const Restore = defineComponent({ props: { value: { type: "string", editable: true }, restored: { type: "string" } },
    mount({ props, writeBinding }) {
      const element = document.createElement("input");
      element.value = String(props.value);
      writeBinding("value", props.restored);
      return { element, update(next) { element.value = String(next.value); } };
    },
  });
  const Preview = defineComponent({ props: { form: { type: "object" } }, mount({ props }) {
    const element = document.createElement("output");
    const update = ({ form }: Record<string, unknown>) => {
      const { title, note } = form as { title: string; note: string };
      paints.push([title, note]);
      if (reject && note === "restored note") throw new Error("Preview rejected note");
      element.textContent = title + " / " + note;
    };
    update(props);
    return { element, update };
  } });
  const state = { form: { title: "initial", note: "initial" } };
  const preview: UISpec["root"] = { id: "preview", type: "Preview", bind: { form: "state.form" } };
  const button: UISpec["root"] = { id: "save", type: "Button", on: { press: { action: "save", args: { form: { from: "state.form" } } } } };
  const restored = { title: "restored title", note: "restored note" };
  function field(key: keyof typeof restored): UISpec["root"] {
    return { id: key, type: "Restore", props: { restored: restored[key] }, bind: { value: `state.form.${key}` } };
  }
  function spec(children: UISpec["root"][]): UISpec {
    const editor = { type: "Stack", children };
    return scope === "root" ? { schemaVersion: "1.2", id: "form", root: editor, state } :
      { schemaVersion: "1.2", id: "form", root: { type: "Stack", repeat: { from: "data.rows", key: "id", state, template: editor } } };
  }
  const view = createUnfol({ components: { Stack, Preview, Restore, Button }, actions: { save } })
    .mount(host, spec([preview, button]), { data: { rows: [{ id: 1 }] } });
  const originalButton = host.querySelector("button")!;
  const originalPreview = host.querySelector("output")!;
  const revised = spec([field("title"), preview, field("note"), button]);
  expect(() => view.updateSpec(revised)).toThrow("Preview rejected note");
  expect(paints).toEqual([["initial", "initial"], ["restored title", "initial"], ["restored title", "restored note"], ["initial", "initial"]]);
  expect(view.active).toBe(true);
  expect(host.querySelector("button")).toBe(originalButton);
  expect(host.querySelector("output")).toBe(originalPreview);
  expect(host.querySelectorAll("input")).toHaveLength(0);
  originalButton.click();
  expect(save).toHaveBeenLastCalledWith(state, view);
  reject = false;
  view.updateSpec(revised);
  expect(host.querySelector("output")!.textContent).toBe("restored title / restored note");
  originalButton.click();
  expect(save).toHaveBeenLastCalledWith({ form: restored }, view);
});

it.each(["1.0", "1.1"])("preserves binary metadata, offsets, and a common private buffer under schema %s", schemaVersion => {
  const buffer = new ArrayBuffer(12);
  const bytes = new Uint8Array(buffer, 4, 3);
  const units = Symbol("units");
  const dv = Object.defineProperties(new DataView(buffer, 4, 2), {
    units: { value: "count", enumerable: false },
    [units]: { value: bytes },
    bufferRef: { value: buffer, enumerable: true },
  });
  bytes[0] = 3;
  const packet = { bytes, dv, buffer };
  const save = vi.fn();
  const view = createUnfol({ components: { Button }, actions: { save } }).mount(document.createElement("div"), {
    schemaVersion, root: { type: "Button", on: { press: { action: "save", args: { packet: { from: "data.packet" } } } } },
  }, { data: { packet } });
  (view.element as HTMLButtonElement).click();
  const accepted = save.mock.calls[0]![0].packet as typeof packet;
  expect(Object.getOwnPropertyDescriptor(accepted.dv, "units")).toMatchObject({ value: "count", enumerable: false });
  expect(Object.getOwnPropertyDescriptor(accepted.dv, units)?.value).toBe(accepted.bytes);
  expect(Object.getOwnPropertyDescriptor(accepted.dv, "bufferRef")?.value).toBe(accepted.buffer);
  expect(accepted.dv.buffer).toBe(accepted.bytes.buffer);
  expect(accepted.dv.buffer).toBe(accepted.buffer);
  expect([accepted.dv.byteOffset, accepted.dv.byteLength, accepted.bytes.byteOffset, accepted.bytes.length]).toEqual([4, 2, 4, 3]);
  accepted.dv.setUint8(0, 9);
  expect(accepted.bytes[0]).toBe(9);
  expect(bytes[0]).toBe(3);
});

it("reconnects a stable record through reordered sets and map keys without using iteration order", () => {
  const a = { id: "A" };
  const b = { id: "B" };
  const originalOrder = { id: "A", note: "initial" };
  const editedOrder = { id: "A", note: "edited" };
  const previous = { set: new Set([originalOrder, b]), map: new Map([[a, originalOrder], [b, b]]) };
  const current = { set: new Set([b, editedOrder]), map: new Map([[b, b], [{ ...a }, editedOrder]]) };
  const result = revisionState({ ...previous, summary: { selected: originalOrder, key: a } }, current, previous);
  const summary = result.summary as { selected: typeof editedOrder; key: typeof a };
  expect(summary.selected.note).toBe("edited");
  expect((result.set as typeof current.set).has(summary.selected)).toBe(true);
  expect((result.map as typeof current.map).get(summary.key)).toBe(summary.selected);
});

it.each([false, true])("keeps a new order reference when two initially aliased state fields diverge (reverse layout: %s)", reverse => {
  const a = { id: "A", title: "original A" };
  const b = { id: "B", title: "selection B" };
  const preferred = { ...a, title: "edited A" };
  const previous = { id: "view label", ...(reverse ? { selection: a, featured: a } : { featured: a, selection: a }) };
  const current = { id: "edited view label", featured: preferred, selection: b };
  const result = revisionState({ ...previous, summary: { featured: a } }, current, previous);
  expect((result.summary as { featured: unknown }).featured).toBe(result.featured);
  expect(result.featured).toEqual(preferred);
  expect(result.selection).toEqual(b);
  expect(result.id).toBe(current.id);

  const ambiguous = revisionState({ ...previous, summary: { featured: a } },
    { featured: preferred, selection: { ...a, title: "another local A" } }, previous);
  expect((ambiguous.summary as { featured: unknown }).featured).toEqual(a);
  expect((ambiguous.summary as { featured: unknown }).featured).not.toBe(ambiguous.featured);
});

it.each(["root", "row"])("rolls back an edit that failed to paint and restores the last revision in a %s", scope => {
  const host = document.createElement("div");
  const save = vi.fn();
  let edit!: (note: string) => void;
  let reject = true;
  const paints: string[] = [];
  const Editor = defineComponent({ props: { note: { type: "string", editable: true } }, mount({ writeBinding }) {
    edit = note => writeBinding("note", note);
    return { element: document.createElement("input"), update() {} };
  } });
  const Preview = defineComponent({ props: { form: { type: "object" } }, mount({ props }) {
    const element = document.createElement("output");
    const update = ({ form }: Record<string, unknown>) => {
      const note = (form as { note: string }).note;
      paints.push(note);
      if (reject && note === "draft") throw new Error("Temporary preview failure");
      element.textContent = note;
      (form as { note: string }).note = "mutated by preview";
    };
    update(props);
    return { element, update };
  } });
  const Late = defineComponent({ mount() { throw new Error("Revision failed"); } });
  const state = { form: { note: "original" }, other: { note: "temporary" } };
  function form(revise: boolean): UISpec {
    const editor: UISpec["root"] = { type: "Stack", children: [
      { id: "editor", type: "Editor", bind: { note: "state.form.note" } },
      { id: "preview", type: "Preview", bind: { form: revise ? "state.other" : "state.form" } },
      { id: "save", type: "Button", on: { press: { action: "save", args: { note: { from: "state.form.note" } } } } },
    ] };
    if (revise) editor.children!.push({ type: "Late" });
    return scope === "root" ? { schemaVersion: "1.2", id: "form", root: editor, state } :
      { schemaVersion: "1.2", id: "form", root: { type: "Stack",
        repeat: { from: "data.rows", key: "id", state, template: editor } } };
  }
  const view = createUnfol({ components: { Stack, Button, Late, Editor, Preview }, actions: { save } })
    .mount(host, form(false), { data: { rows: [{ id: "A" }] } });
  const output = host.querySelector("output")!;
  expect(() => edit("draft")).toThrow("Temporary preview failure");
  expect(output.textContent).toBe("original");
  expect(() => view.updateSpec(form(true))).toThrow("Revision failed");
  expect(paints).toEqual(["original", "draft", "original", "temporary", "original"]);
  expect(view.active).toBe(true);
  expect(host.querySelector("output")).toBe(output);
  const button = host.querySelector("button")!;
  button.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ note: "original" }, view);
  save.mockClear();
  reject = false;
  view.updateData(scope === "root" ? {} : { rows: [{ id: "A" }] });
  expect(output.textContent).toBe("original");
  edit("draft");
  expect(output.textContent).toBe("draft");
  button.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ note: "draft" }, view);
});

it.each(["1.0", "1.1"])("preserves a buffer reachable through opaque Error.cause in schema %s", schemaVersion => {
  const buffer = new ArrayBuffer(8);
  const cause = Object.assign(new DataView(buffer, 2, 4), { units: "count" });
  const failure = Object.assign(new Error("bad reading", { cause }), { code: "E_SENSOR" });
  const bytes = new Uint8Array(buffer, 2, 4);
  const independent = new Uint8Array([5]);
  bytes[0] = 3;
  const packet = { failure, bytes, independent };
  const submit = vi.fn();
  const view = createUnfol({ components: { Button }, actions: { submit } }).mount(document.createElement("div"), {
    schemaVersion, root: { type: "Button", on: { press: { action: "submit", args: { packet: { from: "data.packet" } } } } },
  }, { data: { packet } });
  (view.element as HTMLButtonElement).click();
  const accepted = submit.mock.calls[0]![0].packet as typeof packet;
  expect(accepted.failure).toBe(failure);
  expect(accepted.failure.code).toBe("E_SENSOR");
  const acceptedView = accepted.failure.cause as typeof cause;
  expect(acceptedView.units).toBe("count");
  expect(acceptedView.buffer).toBe(accepted.bytes.buffer);
  acceptedView.setUint8(0, 9);
  expect(accepted.bytes[0]).toBe(9);
  accepted.independent[0] = 99;
  expect(independent[0]).toBe(5);
});

it("grafts new DataView and typed-array aliases onto the retained edited binary buffer", () => {
  const buffer = new ArrayBuffer(12);
  const bytes = new Uint8Array(buffer, 2, 6);
  bytes[0] = 3;
  const state: Record<string, unknown> = { bytes };
  const save = vi.fn();
  let edit!: () => void;
  const Byte = defineComponent({ props: { value: { type: "number", editable: true } }, mount({ writeBinding }) {
    edit = () => writeBinding("value", 9);
    return { element: document.createElement("input"), update() {} };
  } });
  const initial: UISpec = { schemaVersion: "1.2", id: "reading", root: { type: "Stack", children: [
    { type: "Byte", bind: { value: "state.bytes.0" } },
    { type: "Button", on: { press: { action: "save", args: { bytes: { from: "state.bytes" } } } } },
  ] } };
  const host = document.createElement("div");
  const view = createUnfol({ components: { Stack, Byte, Button }, actions: { save } }).mount(host, initial, { state });
  edit();
  const reading = new DataView(buffer, 2, 3);
  state.summary = { reading, alias: reading, words: new Uint16Array(buffer, 2, 2) };
  const next = structuredClone(initial);
  next.root.children![1]!.on!.press!.args!.summary = { from: "state.summary" };
  view.updateSpec(next);
  host.querySelector("button")!.click();
  const accepted = save.mock.calls[0]![0] as { bytes: Uint8Array; summary: typeof state.summary };
  const summary = accepted.summary as { reading: DataView; alias: DataView; words: Uint16Array };
  expect(summary.reading).toBe(summary.alias);
  expect(summary.words).toBeInstanceOf(Uint16Array);
  expect(summary.reading.buffer).toBe(accepted.bytes.buffer);
  expect(summary.words.buffer).toBe(accepted.bytes.buffer);
  expect([summary.reading.byteOffset, summary.reading.byteLength, summary.words.byteOffset, summary.words.length]).toEqual([2, 3, 2, 2]);
  expect(summary.reading.getUint8(0)).toBe(9);
  expect(accepted.bytes[0]).toBe(9);
  expect(bytes[0]).toBe(3);
});

it.each(["mount", "revision"])("commits a conditional first restoration during %s and reconciles both editors", mode => {
  const save = vi.fn();
  const Note = defineComponent({ props: {
    enabled: { type: "boolean" },
    note: { type: "string", editable: true },
  }, mount({ props, writeBinding }) {
    const element = document.createElement("textarea");
    element.value = String(props.note);
    if (props.enabled) writeBinding("note", element.value + "restored");
    return { element };
  } });
  const Enable = defineComponent({ props: { enabled: { type: "boolean", editable: true } }, mount({ writeBinding }) {
    writeBinding("enabled", true);
    return { element: document.createElement("input") };
  } });
  const initial: UISpec = { schemaVersion: "1.2", id: "notes", state: { enabled: false, note: "" }, root: {
    type: "Stack", children: [
      { id: "save", type: "Button", on: { press: { action: "save", args: { note: { from: "state.note" } } } } },
    ],
  } };
  const next = structuredClone(initial);
  next.root.children!.unshift({ type: "Note", id: "note", bind: { enabled: "state.enabled", note: "state.note" } },
    { type: "Enable", id: "flag", bind: { enabled: "state.enabled" } });
  const host = document.createElement("div");
  const view = createUnfol({ components: { Stack, Note, Enable, Button }, actions: { save } })
    .mount(host, mode === "mount" ? next : initial);
  if (mode === "revision") view.updateSpec(next);
  expect(host.querySelector("textarea")?.value).toBe("restored");
  host.querySelector("button")!.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ note: "restored" }, view);
});

it.each(["commit", "reject"])("reconciles the alias changed before a later initializer detaches its source (%s)", outcome => {
  function initializer(type: PropType, value: unknown) {
    return defineComponent({ props: { value: { type, editable: true } }, mount({ writeBinding }) {
      writeBinding("value", value);
      return { element: document.createElement("input") };
    } });
  }
  const Preview = defineComponent({ props: { draft: { type: "object" } }, mount({ props }) {
    const element = document.createElement("output");
    function update(next: Record<string, unknown>) {
      const note = (next.draft as { note: string }).note;
      if (outcome === "reject" && note === "restored") throw new Error("Preview rejected draft");
      element.textContent = note;
    }
    update(props);
    return { element, update };
  } });
  const shared = { note: "original" };
  const state = { started: false, form: { entry: shared }, preview: shared };
  const initial: UISpec = { id: "form", schemaVersion: "1.2", root: { type: "Stack", children: [
    { type: "Preview", id: "preview", bind: { draft: "state.preview" } },
    { type: "Button", id: "save", on: { press: { action: "save", args: { note: { from: "state.preview.note" } } } } },
  ] } };
  const next = structuredClone(initial);
  next.root.children!.unshift({ type: "Start", id: "start", bind: { value: "state.started" } });
  next.root.children!.splice(2, 0,
    { type: "Restore", id: "restore", bind: { value: "state.form.entry.note" } },
    { type: "Detach", id: "detach", bind: { value: "state.form.entry" } });
  const host = document.createElement("div");
  const save = vi.fn();
  const view = createUnfol({ components: { Stack, Preview, Button, Start: initializer("boolean", true),
    Restore: initializer("string", "restored"), Detach: initializer("object", { note: "detached" }) }, actions: { save } })
    .mount(host, initial, { state });
  const preview = host.querySelector("output")!;
  if (outcome === "reject") expect(() => view.updateSpec(next)).toThrow("Preview rejected draft");
  else view.updateSpec(next);
  const note = outcome === "commit" ? "restored" : "original";
  expect(view.active).toBe(true);
  expect(host.querySelector("output")).toBe(preview);
  expect(preview.textContent).toBe(note);
  expect(host.querySelectorAll("input")).toHaveLength(outcome === "commit" ? 3 : 0);
  host.querySelector("button")!.click();
  expect(save).toHaveBeenCalledExactlyOnceWith({ note }, view);
});

it("preserves growing and fixed binary views when rebinding them to a retained resizable buffer", () => {
  const Resizable = ArrayBuffer as unknown as new(length: number, options: { maxByteLength: number }) =>
    ArrayBuffer & { resize(length: number): void };
  const buffer = new Resizable(4, { maxByteLength: 12 });
  const bytes = new Uint8Array(buffer);
  const state: Record<string, unknown> = { bytes };
  const receive = vi.fn();
  const initial: UISpec = { id: "binary", schemaVersion: "1.2", root: { type: "Button", on: {
    press: { action: "receive", args: { bytes: { from: "state.bytes" } } },
  } } };
  const host = document.createElement("div");
  const view = createUnfol({ components: { Button }, actions: { receive } }).mount(host, initial, { state });
  const details = {
    trackingData: new DataView(buffer, 2),
    fixedData: new DataView(buffer, 2, 2),
    trackingWords: new Uint16Array(buffer, 2),
    fixedWords: new Uint16Array(buffer, 2, 1),
    emptyTracking: new Uint8Array(buffer, 4),
    emptyFixed: new Uint8Array(buffer, 4, 0),
    emptyTrackingData: new DataView(buffer, 4),
    emptyFixedData: new DataView(buffer, 4, 0),
  };
  state.details = details;
  const next = structuredClone(initial);
  next.root.on!.press!.args!.details = { from: "state.details" };
  view.updateSpec(next);
  host.querySelector("button")!.click();
  const accepted = receive.mock.calls[0]![0] as { bytes: Uint8Array; details: typeof details };
  const views = Object.values(accepted.details);
  const commonBuffer = accepted.bytes.buffer as typeof buffer;

  expect(views.every(view => view.buffer === commonBuffer)).toBe(true);
  expect(views.map(view => view.byteOffset)).toEqual([2, 2, 2, 2, 4, 4, 4, 4]);
  expect(views.map(view => view.byteLength)).toEqual([2, 2, 2, 2, 0, 0, 0, 0]);
  commonBuffer.resize(9);
  expect(accepted.bytes.byteLength).toBe(9);
  expect(views.map(view => view.byteLength)).toEqual([7, 2, 6, 2, 5, 0, 5, 0]);
  commonBuffer.resize(4);
  expect(views.map(view => view.byteLength)).toEqual([2, 2, 2, 2, 0, 0, 0, 0]);
  expect(buffer.byteLength).toBe(4);
});

it.each(["typed arrays", "tracking DataView", "fixed DataView"])(
  "handles empty %s at the original buffer capacity when retaining a larger buffer", kind => {
    const Resizable = ArrayBuffer as unknown as new(length: number, options: { maxByteLength: number }) =>
      ArrayBuffer & { resize(length: number): void };
    const original = new Resizable(4, { maxByteLength: 4 });
    const bytes = new Uint8Array(original);
    const state: Record<string, unknown> = { bytes };
    const replacement = new Resizable(8, { maxByteLength: 12 });
    new Uint8Array(replacement)[4] = 9;
    let edit!: () => void;
    const Replace = defineComponent({ props: { bytes: { type: "object", editable: true } }, mount({ writeBinding }) {
      edit = () => writeBinding("bytes", new Uint8Array(replacement));
      return { element: document.createElement("input"), update() {} };
    } });
    const initial: UISpec = { id: "binary", schemaVersion: "1.2", root: { type: "Stack", children: [
      { type: "Replace", bind: { bytes: "state.bytes" } },
      { type: "Button", on: { press: { action: "receive", args: { bytes: { from: "state.bytes" } } } } },
    ] } };
    const host = document.createElement("div"), receive = vi.fn();
    const view = createUnfol({ components: { Stack, Replace, Button }, actions: { receive } }).mount(host, initial, { state });
    edit();
    const details = { tracking: new Uint8Array(original, 4), fixed: new Uint8Array(original, 4, 0) };
    state.details = kind === "typed arrays" ? details : {
      ...details, data: new DataView(original, 4, kind === "tracking DataView" ? undefined : 0),
    };
    const next = structuredClone(initial);
    next.root.children![1]!.on!.press!.args!.details = { from: "state.details" };
    if (kind === "typed arrays") view.updateSpec(next);
    else expect(() => view.updateSpec(next)).toThrow(/empty DataView with ambiguous length tracking/);

    expect(view.active).toBe(true);
    host.querySelector("button")!.click();
    type Result = { bytes: Uint8Array; details?: typeof details & { data?: DataView } };
    function received() { return receive.mock.lastCall![0] as Result; }
    expect(received().bytes[4]).toBe(9);
    if (kind !== "typed arrays") {
      expect(received()).not.toHaveProperty("details");
      const probeable = new Resizable(4, { maxByteLength: 5 });
      state.bytes = new Uint8Array(probeable);
      state.details = { data: new DataView(probeable, 4, kind === "tracking DataView" ? undefined : 0) };
      view.updateSpec(next);
      host.querySelector("button")!.click();
      const { bytes, details } = received();
      expect(details!.data!.buffer).toBe(bytes.buffer);
      expect(details!.data!.byteLength).toBe(kind === "tracking DataView" ? 4 : 0);
    } else {
      const { bytes, details } = received();
      const { tracking, fixed } = details!;
      expect(tracking.buffer).toBe(bytes.buffer);
      expect(fixed.buffer).toBe(tracking.buffer);
      expect([tracking.byteOffset, tracking.byteLength, tracking[0], fixed.byteLength]).toEqual([4, 4, 9, 0]);
      (bytes.buffer as typeof replacement).resize(12);
      expect([tracking.byteLength, fixed.byteLength]).toEqual([8, 0]);
    }
    expect(original.byteLength).toBe(4);
  },
);

it("aborts a cancellable host action when its view unmounts", () => {
  let signal: AbortSignal | undefined;
  let finish!: () => void;
  const save = vi.fn((_args: Record<string, unknown>, _view: View, context?: ActionContext) => {
    signal = context?.signal;
    return new Promise<void>(resolve => { finish = resolve; });
  });
  const host = document.body.appendChild(document.createElement("div"));
  const view = createUnfol({
    components: { Stack, Button },
    actions: { save: { run: save, cancellable: true } },
  }).mount(host, { schemaVersion: "1.2", root: { type: "Stack", children: [
    { id: "save", type: "Button", props: { text: "Save" }, on: { press: { action: "save", status: "saving" } } },
  ] }, state: { saving: "idle" } });
  host.querySelector("button")!.click();
  expect(signal).toBeDefined();
  expect(signal!.aborted).toBe(false);
  view.unmount();
  expect(signal!.aborted).toBe(true);
  finish();
});

it("uses a fresh key for a non-retryable host action after an uncertain failure", async () => {
  const keys: string[] = [];
  const errors: unknown[] = [];
  const Status = defineComponent({ props: { text: { type: "string" } }, mount({ props }) {
    const element = document.createElement("output");
    const update = (next: Record<string, unknown>) => { element.textContent = String(next.text); };
    update(props);
    return { element, update };
  } });
  const save = vi.fn((_args: Record<string, unknown>, _view: View, context?: ActionContext) => {
    keys.push(context!.idempotencyKey);
    throw new Error("Uncertain write");
  });
  const host = document.body.appendChild(document.createElement("div"));
  createUnfol({
    components: { Stack, Button, Status },
    actions: { save: { run: save, retryable: false } },
  }, { onError: error => errors.push(error) }).mount(host, { schemaVersion: "1.2", root: { type: "Stack", children: [
    { id: "status", type: "Status", bind: { text: "state.saving" } },
    { id: "save", type: "Button", props: { text: "Save" }, on: { press: { action: "save", status: "saving" } } },
  ] }, state: { saving: "idle" } });
  const button = host.querySelector("button")!;
  button.click();
  await vi.waitFor(() => expect(host.querySelector("output")!.textContent).toBe("error"));
  button.click();
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(errors).toHaveLength(2);
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe(keys[1]);
});

it("calls an action method with its registration as the receiver", () => {
  class HostAction {
    #owner = "host";
    calls = 0;
    run(_args: Record<string, unknown>, _view: View, _context?: ActionContext) {
      this.calls++;
      if (this.#owner !== "host") throw new Error("Missing receiver");
    }
  }
  const action = new HostAction();
  const host = document.body.appendChild(document.createElement("div"));
  createUnfol({ components: { Stack, Button }, actions: { save: action } }).mount(host, {
    schemaVersion: "1.2", state: { saving: "idle" }, root: { type: "Stack", children: [
      { id: "save", type: "Button", props: { text: "Save" }, on: { press: { action: "save", status: "saving" } } },
    ] },
  });
  host.querySelector("button")!.click();
  expect(action.calls).toBe(1);
});

it("copies the current keyed row into one view-state commit and rolls back a rejected batch", () => {
  const paints: unknown[][] = [];
  const onError = vi.fn();
  const Summary = defineComponent({
    props: { first: { type: "string" }, second: { type: "string", values: ["initial", "A", "B"] }, disabled: { type: "boolean" } },
    mount({ props }) {
      const element = document.createElement("output");
      const update = (next: Record<string, unknown>) => { paints.push([next.first, next.second, next.disabled]); };
      update(props);
      return { element, update };
    },
  });
  const runtime = createUnfol({ components: { Stack, Button, Summary } }, { onError });
  const target = document.createElement("main");
  const view = runtime.mount(target, {
    schemaVersion: "1.2", state: { first: "initial", second: "initial" }, root: { type: "Stack", children: [
      { type: "Summary", bind: { first: "state.first", second: "state.second" }, conditions: { disabled: { any: [
        { from: "state.first", equals: "A" }, { all: [{ from: "state.first", equals: "B" }, { from: "state.second", equals: "B" }] },
      ] } } },
      { type: "Stack", repeat: { from: "data.rows", key: "id", template: { type: "Button", bind: { text: "item.id" }, on: {
        press: { action: "state.patch", patch: { scope: "view", set: { "state.first": { from: "item.id" }, "state.second": { from: "item.value" } } } },
      } } } },
      { type: "Button", props: { text: "swap" }, on: { press: { action: "state.patch", patch: { set: {
        "state.first": { from: "state.second" }, "state.second": { from: "state.first" },
      } } } } },
    ] },
  }, { data: { rows: [{ id: "A", value: "B" }, { id: "B", value: "invalid" }] } });
  const [a, b, swap] = target.querySelectorAll("button");
  a!.click();
  swap!.click();
  b!.click();
  expect(onError).toHaveBeenCalledTimes(1);
  expect(paints).toEqual([["initial", "initial", false], ["A", "B", true], ["B", "A", false]]);
  view.updateData({ rows: [{ id: "B", value: "B" }, { id: "A", value: "A" }] });
  b!.click();
  expect(paints.at(-1)).toEqual(["B", "B", true]);
});
