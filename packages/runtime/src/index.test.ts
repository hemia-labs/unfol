import * as core from "@unfol/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createUnfol, defineComponent, MountError } from "./index";

vi.mock("@unfol/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@unfol/core")>();
  return { ...actual, validateSpec: vi.fn(actual.validateSpec) };
});

const Heading = defineComponent({
  props: { text: { type: "string" } },
  mount({ props }) {
    const element = document.createElement("h1");
    element.textContent = String(props.text);
    return { element };
  },
});

const Stack = defineComponent({
  acceptsChildren: true,
  mount() {
    return { element: document.createElement("section") };
  },
});

const spec = {
  schemaVersion: "1.0",
  root: { type: "Heading", props: { text: "My orders" } },
};

function captureError(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the callback to throw.");
}

beforeEach(() => {
  document.body.innerHTML = "";
  vi.mocked(core.validateSpec).mockClear();
});

describe("mount", () => {
  it("mounts the root component and unmounts it", () => {
    const container = document.createElement("div");
    document.body.append(container);

    const view = createUnfol({ components: { Heading } }).mount(container, spec);

    expect(container.innerHTML).toBe("<h1>My orders</h1>");
    view.unmount();
    expect(container.innerHTML).toBe("");
  });

  it("mounts inside a detached hyperlink container", () => {
    const container = document.createElement("a");
    const view = createUnfol({ components: { Heading } }).mount(container, spec);

    expect(container.firstElementChild).toBe(view.element);
  });

  it("validates once and preserves the DOM when the version is unsupported", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const runtime = createUnfol({ components: { Heading } });
    runtime.mount(container, spec);
    const title = container.firstElementChild;
    vi.mocked(core.validateSpec).mockClear();

    const error = captureError(() => runtime.mount(container, { ...spec, schemaVersion: "9.9" }));

    expect(core.validateSpec).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({
      code: "UNSUPPORTED_SCHEMA_VERSION",
      path: "schemaVersion",
      reference: "9.9",
    });
    expect(container.firstElementChild).toBe(title);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
  });

  it("unmounts the previous view when another runtime instance mounts into the same container", () => {
    const cleanup = vi.fn();
    const Cleanable = defineComponent({
      props: { text: { type: "string" } },
      mount({ props }) {
        const element = document.createElement("h1");
        element.textContent = String(props.text);
        return { element, unmount: cleanup };
      },
    });
    const container = document.createElement("div");
    document.body.append(container);

    createUnfol({ components: { Heading: Cleanable } }).mount(container, spec);
    createUnfol({ components: { Heading } }).mount(container, spec);

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe("<h1>My orders</h1>");
  });

  it.each([new Error("cleanup failed"), undefined])("keeps the replacement mounted when previous cleanup throws %s", failure => {
    const container = document.createElement("div");
    const cleanup = vi.fn(() => { throw failure; });
    const previous = createUnfol({
      components: { Heading: { ...Heading, mount: context => ({ ...Heading.mount(context), unmount: cleanup }) } },
    }).mount(container, spec);
    const onCleanupError = vi.fn();
    const next = createUnfol({ components: { Heading } }, { onCleanupError }).mount(container, spec);

    expect(previous.active).toBe(false);
    expect(next.active).toBe(true);
    expect(container.firstElementChild).toBe(next.element);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(onCleanupError).toHaveBeenCalledExactlyOnceWith(failure, { view: next, revision: "committed" });
  });

  it("blocks a nested mount into a container being replaced across runtime instances", () => {
    const container = document.createElement("div");
    const mountHeading = vi.fn(Heading.mount);
    const nextRuntime = createUnfol({ components: { Heading: { ...Heading, mount: mountHeading } } });
    const unmount = vi.fn(() => {
      expect(() => nextRuntime.mount(container, spec)).toThrow("mount is already in progress");
    });
    const previous = createUnfol({
      components: {
        Heading: { ...Heading, mount: (context) => ({ ...Heading.mount(context), unmount }) },
      },
    }).mount(container, spec);

    const next = nextRuntime.mount(container, spec);

    expect(mountHeading).toHaveBeenCalledTimes(1);
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(previous.active).toBe(false);
    expect(container.firstElementChild).toBe(next.element);
    expect(nextRuntime.mount(container, spec).active).toBe(true);
    expect(next.active).toBe(false);
  });

  it("blocks a replacement while the previous view is updating", () => {
    const container = document.createElement("div");
    const replacement = createUnfol({ components: { Heading } });
    const Updating = defineComponent({
      ...Heading,
      mount(context) {
        const { element } = Heading.mount(context);
        return { element, update(props) {
          expect(() => replacement.mount(container, spec)).toThrow("cannot unmount during a component update");
          element.textContent = String(props.text);
        } };
      },
    });
    const view = createUnfol({ components: { Heading: Updating } }).mount(container, {
      schemaVersion: "1.0", root: { type: "Heading", bind: { text: "data.text" } },
    }, { data: { text: "Before" } });

    view.updateData({ text: "After" });
    expect(view.active).toBe(true);
    expect(container.firstElementChild).toBe(view.element);
    expect(container.textContent).toBe("After");
  });

  it("keeps the previous view when the new component fails to mount", () => {
    const Failing = defineComponent({
      mount() {
        throw new Error("mount failed");
      },
    });
    const container = document.createElement("div");
    document.body.append(container);
    const runtime = createUnfol({ components: { Heading, Failing } });
    const view = runtime.mount(container, spec);
    const title = container.firstElementChild;

    const error = captureError(() =>
      runtime.mount(container, { schemaVersion: "1.0", root: { type: "Failing" } }),
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("mount failed");
    expect(container.firstElementChild).toBe(title);
    expect(container.querySelectorAll("h1")).toHaveLength(1);

    view.unmount();
    expect(container.innerHTML).toBe("");
  });

  it.each(["container", "ancestor", "shadow host"])("keeps the previous view when a component returns its %s", kind => {
    const ancestor = document.createElement("div");
    const container = document.createElement("div");
    const parent = kind === "shadow host" ? ancestor.attachShadow({ mode: "closed" }) : ancestor;
    parent.append(container);
    document.body.append(ancestor);
    const cleanup = vi.fn();
    const runtime = createUnfol({ components: {
      Heading: { ...Heading, mount: context => ({ ...Heading.mount(context), unmount: cleanup }) },
      Invalid: { mount: () => ({ element: kind === "container" ? container : ancestor }) },
    } });
    const view = runtime.mount(container, spec);

    expect(() => runtime.mount(container, { schemaVersion: "1.0", root: { type: "Invalid" } }))
      .toThrow("a component cannot return the mount container or one of its ancestors");

    expect(cleanup).not.toHaveBeenCalled();
    expect(view.active).toBe(true);
    expect(container.isConnected).toBe(true);
    expect(container.parentNode).toBe(parent);
    expect(container.firstElementChild).toBe(view.element);
  });

  it("removes the element and stays idempotent when cleanup throws", () => {
    const cleanup = vi.fn(() => {
      throw new Error("cleanup failed");
    });
    const Fragile = defineComponent({
      props: { text: { type: "string" } },
      mount({ props }) {
        const element = document.createElement("h1");
        element.textContent = String(props.text);
        return { element, unmount: cleanup };
      },
    });
    const container = document.createElement("div");
    document.body.append(container);
    const view = createUnfol({ components: { Heading: Fragile } }).mount(container, spec);

    expect(() => view.unmount()).toThrow("cleanup failed");
    expect(container.innerHTML).toBe("");
    expect(() => view.unmount()).not.toThrow();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("mounts Stack children in declaration order", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const runtime = createUnfol({ components: { Stack, Heading } });

    const view = runtime.mount(container, {
      schemaVersion: "1.0",
      root: {
        type: "Stack",
        children: [
          { type: "Heading", props: { text: "First" } },
          {
            type: "Stack",
            children: [{ type: "Heading", props: { text: "Second" } }],
          },
        ],
      },
    });

    expect([...container.querySelectorAll("h1")].map((element) => element.textContent)).toEqual([
      "First",
      "Second",
    ]);

    view.unmount();
    expect(container.innerHTML).toBe("");
  });

  it("rejects children on a component without acceptsChildren before touching the DOM", () => {
    const container = document.createElement("div");
    container.innerHTML = "<p>previous</p>";
    const runtime = createUnfol({ components: { Stack, Heading } });

    const error = captureError(() =>
      runtime.mount(container, {
        schemaVersion: "1.0",
        root: {
          type: "Heading",
          props: { text: "My orders" },
          children: [{ type: "Heading", props: { text: "Child" } }],
        },
      }),
    );

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({
      code: "UNEXPECTED_CHILDREN",
      path: "root.children",
      reference: "Heading",
    });
    expect(container.innerHTML).toBe("<p>previous</p>");
  });

  it("reports the failing child path", () => {
    const container = document.createElement("div");
    const runtime = createUnfol({ components: { Stack, Heading } });

    const error = captureError(() =>
      runtime.mount(container, {
        schemaVersion: "1.0",
        root: { type: "Stack", children: [{ type: "Missing" }] },
      }),
    );

    expect(error).toMatchObject({
      code: "UNKNOWN_COMPONENT",
      path: "root.children[0].type",
      reference: "Missing",
    });
  });

  it("cleans children before the parent and empties the container", () => {
    const calls: string[] = [];
    const cleanable = (name: string, acceptsChildren = false) =>
      defineComponent({
        acceptsChildren,
        mount() {
          const element = document.createElement("div");
          element.textContent = name;
          return { element, unmount: () => calls.push(name) };
        },
      });
    const container = document.createElement("div");
    document.body.append(container);
    const runtime = createUnfol({
      components: {
        Stack: cleanable("Stack", true),
        A: cleanable("A"),
        B: cleanable("B"),
      },
    });

    const view = runtime.mount(container, {
      schemaVersion: "1.0",
      root: { type: "Stack", children: [{ type: "A" }, { type: "B" }] },
    });
    view.unmount();

    expect(calls).toEqual(["A", "B", "Stack"]);
    expect(container.innerHTML).toBe("");
  });

  it("preserves undefined as the first cleanup error", () => {
    const calls: string[] = [];
    const broken = (name: string, value: unknown, acceptsChildren = false) =>
      defineComponent({
        acceptsChildren,
        mount() {
          return {
            element: document.createElement("div"),
            unmount: () => {
              calls.push(name);
              throw value;
            },
          };
        },
      });
    const container = document.createElement("div");
    document.body.append(container);
    const runtime = createUnfol({
      components: {
        Stack: broken("Stack", new Error("parent"), true),
        First: broken("First", undefined),
        Second: broken("Second", new Error("second")),
      },
    });
    const view = runtime.mount(container, {
      schemaVersion: "1.0",
      root: { type: "Stack", children: [{ type: "First" }, { type: "Second" }] },
    });

    const error = captureError(() => view.unmount());

    expect(error).toBeUndefined();
    expect(calls).toEqual(["First", "Second", "Stack"]);
    expect(container.innerHTML).toBe("");
  });

  it("preserves null as the first cleanup error", () => {
    const broken = (name: string, value: unknown) =>
      defineComponent({
        mount() {
          return {
            element: document.createElement("div"),
            unmount: () => {
              throw value;
            },
          };
        },
      });
    const container = document.createElement("div");
    document.body.append(container);
    const runtime = createUnfol({
      components: {
        Stack: defineComponent({
          acceptsChildren: true,
          mount() {
            return { element: document.createElement("div") };
          },
        }),
        First: broken("First", null),
        Second: broken("Second", new Error("second")),
      },
    });
    const view = runtime.mount(container, {
      schemaVersion: "1.0",
      root: {
        type: "Stack",
        children: [{ type: "First" }, { type: "Second" }],
      },
    });

    const error = captureError(() => view.unmount());

    expect(error).toBeNull();
  });

  it("rejects inherited component names with UNKNOWN_COMPONENT", () => {
    const runtime = createUnfol({ components: { Heading } });

    const error = captureError(() =>
      runtime.mount(document.createElement("div"), {
        schemaVersion: "1.0",
        root: { type: "toString" },
      }),
    );

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({ code: "UNKNOWN_COMPONENT", reference: "toString" });
  });

  it("checks required props before mounting and accepts both literals and bindings", () => {
    const mount = vi.fn(Heading.mount);
    const runtime = createUnfol({ components: { Heading: {
      ...Heading, props: { text: { type: "string", required: true } }, mount,
    } } });
    const container = document.createElement("div");
    expect(captureError(() => runtime.mount(container, { ...spec, root: { type: "Heading" } }))).toMatchObject({
      code: "MISSING_PROP", path: "root.props.text",
    });
    expect(mount).not.toHaveBeenCalled();
    runtime.mount(container, spec);
    expect(container.textContent).toBe("My orders");
    runtime.mount(container, { ...spec, root: { type: "Heading", bind: { text: "data.title" } } }, { data: { title: "A-17" } });
    expect(container.textContent).toBe("A-17");
  });

  it("rejects inherited prop names with UNKNOWN_PROP", () => {
    const runtime = createUnfol({ components: { Heading } });

    const error = captureError(() =>
      runtime.mount(document.createElement("div"), {
        schemaVersion: "1.0",
        root: { type: "Heading", props: { toString: "x" } },
      }),
    );

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({ code: "UNKNOWN_PROP", reference: "toString" });
  });

  it("reports the schema error before a missing container", () => {
    const runtime = createUnfol({ components: { Heading } });

    const error = captureError(() =>
      runtime.mount("#missing", { ...spec, schemaVersion: "9.9" }),
    );

    expect(error).toBeInstanceOf(MountError);
    expect(error).toMatchObject({
      code: "UNSUPPORTED_SCHEMA_VERSION",
      path: "schemaVersion",
      reference: "9.9",
    });
  });
});
