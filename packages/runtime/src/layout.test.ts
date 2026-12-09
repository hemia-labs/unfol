import { expect, it } from "vitest";
import { inspectLayout } from "./layout";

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
