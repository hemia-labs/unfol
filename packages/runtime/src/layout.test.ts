import { expect, it } from "vitest";
import { createUnfol } from "./index";
import { createLayoutComponents, inspectLayout } from "./layout";

function box(clientWidth: number, scrollWidth = clientWidth) {
  const element = document.createElement("div");
  Object.defineProperties(element, {
    clientWidth: { value: clientWidth },
    scrollWidth: { value: scrollWidth },
    getClientRects: { value: () => [new DOMRect()] },
  });
  return element;
}

it("checks the view boundary and ignores intentionally scrollable targets", () => {
  const root = box(320, 360);
  const child = box(320, 620);
  root.append(child);
  expect(inspectLayout(root, [{ nodeId: "table", element: child, allowHorizontalScroll: true }])).toEqual([
    { code: "HORIZONTAL_OVERFLOW", nodeId: "root", actualWidth: 320, requiredWidth: 360, containerWidth: 320 },
  ]);

  const fittingRoot = box(320);
  fittingRoot.append(child);
  expect(inspectLayout(fittingRoot, [{ nodeId: "table", element: child }])).toEqual([
    { code: "HORIZONTAL_OVERFLOW", nodeId: "table", actualWidth: 320, requiredWidth: 620, containerWidth: 320 },
  ]);
  expect(inspectLayout(fittingRoot, [
    { nodeId: "table", element: child, allowHorizontalScroll: true, minWidth: 480 },
    { nodeId: "detached", element: box(80, 100) },
  ])).toEqual([]);
});

it("rejects unnamed sections even when the host only registers the renderer", () => {
  const runtime = createUnfol({ components: createLayoutComponents() });
  const target = document.createElement("div");
  expect(() => runtime.mount(target, {
    schemaVersion: "1.2", root: { type: "Section", props: { title: "  " } },
  })).toThrow(/non-blank string/);
  const view = runtime.mount(target, {
    schemaVersion: "1.2", root: { type: "Section", bind: { title: "data.name" } },
  }, { data: { name: "Overview" } });
  expect(() => view.updateData({ name: "\n" })).toThrow(/non-blank string/);
  expect(target.querySelector("section")?.getAttribute("aria-label")).toBe("Overview");
  view.updateData({ name: "Readings" });
  expect(target.querySelector("h2")?.textContent).toBe("Readings");
  view.unmount();
});

it("keeps the accepted value when a patch supplies an undeclared string choice", () => {
  const target = document.createElement("div");
  const runtime = createUnfol({ components: {
    Label: {
      props: { tone: { type: "string", values: ["neutral", "warning"] } },
      mount({ props }) {
        const element = document.createElement("span");
        element.textContent = String(props.tone);
        return { element };
      },
    },
  } });
  const view = runtime.mount(target, {
    schemaVersion: "1.2", root: { type: "Label", bind: { tone: "data.tone" } },
  }, { data: { tone: "warning" } });
  expect(() => view.updateData({ tone: "danger" })).toThrow(/one of "neutral", "warning"/);
  expect(target.textContent).toBe("warning");
  view.unmount();
});
