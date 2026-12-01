import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createUnfol,
  defineComponent,
  MountError,
  type ActionHandler,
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
      { type: "Heading", props: { text: "Mis pedidos" } },
      {
        type: "Input",
        props: { label: "Número de pedido" },
        bind: { value: "state.query" },
      },
      {
        type: "Button",
        props: { text: "Buscar" },
        on: {
          press: {
            action: "orders.search",
            args: { query: { from: "state.query" } },
          },
        },
      },
      {
        type: "Table",
        props: { columns: ["numero", "estado"] },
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
    pending!.updateData({ orders: [{ numero: "A-17", estado: "En preparación" }] });

    const table = container.querySelector("table")!;
    expect(table.textContent).toContain("A-17");
    expect(table.textContent).toContain("En preparación");
    expect(input.value).toBe("A-17");
    expect(document.activeElement).toBe(input);
  });

  it("rejects the whole updateData patch when a bound value is invalid", () => {
    const { container, view } = mountInteractive();
    view.updateData({ orders: [{ numero: "A-17", estado: "En preparación" }] });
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

    expect(() => view.updateData({ orders: [{ numero: "A-17", estado: "En preparación" }] })).not.toThrow();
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
    const orders = [{ numero: "A-17", estado: "En preparación" }];

    view.updateData({ orders });
    orders.push({ numero: "B-22", estado: "Entregado" });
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
    const orders = [{ numero: "A-17", estado: "En preparación" }];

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
    const view = createUnfol({ components: { Stack, Input, Button }, actions: { save: vi.fn() } })
      .mount(host, nested, { data: { groups: [rowA, rowB] } });
    typeQuery(host.querySelector("input")!, "left");
    view.updateData({ groups: [rowB, rowA] });
    expect(Array.from(host.querySelectorAll("input"), field => field.value)).toEqual(["", "left"]);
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
