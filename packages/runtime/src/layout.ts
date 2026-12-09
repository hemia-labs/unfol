import { layoutContracts, type LayoutDiagnostic } from "@unfol/core";
import type { ComponentDefinition } from "./index";

export { layoutContracts, layoutGuidance } from "@unfol/core";

export type LayoutOptions = {
  /** CSS length from the host design system. */
  minItemWidth?: string;
  /** CSS length from the host design system. */
  gap?: string;
};

export function createLayoutStyles({ minItemWidth = "12rem", gap = "1rem" }: LayoutOptions = {}) {
  const common = { display: "grid", minInlineSize: 0, gap };
  return {
    Stack: { ...common, gridTemplateColumns: "minmax(0, 1fr)" },
    Grid: { ...common, gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${minItemWidth}), 1fr))` },
  };
}

export function createLayoutComponents(options?: LayoutOptions) {
  const styles = createLayoutStyles(options);
  function component(name: keyof typeof styles): ComponentDefinition {
    return {
      ...layoutContracts[name],
      mount() {
        const element = document.createElement("div");
        Object.assign(element.style, styles[name]);
        return { element };
      },
    };
  }
  const Section: ComponentDefinition = {
    ...layoutContracts.Section,
    mount({ props }) {
      const element = document.createElement("section");
      const heading = document.createElement("h2");
      heading.style.margin = "0";
      Object.assign(element.style, styles.Stack);
      element.append(heading);
      function update(next: Record<string, unknown>) {
        const title = String(next.title);
        heading.textContent = title;
        element.setAttribute("aria-label", title);
      }
      update(props);
      return { element, update };
    },
  };
  return { Stack: component("Stack"), Grid: component("Grid"), Section };
}

export type LayoutTarget = {
  nodeId: string;
  element: HTMLElement;
  /** Minimum useful width in CSS pixels when the view has room for it. */
  minWidth?: number;
  allowHorizontalScroll?: boolean;
};

/** Measure viewport-independent fit after mounting a view with representative data. */
export function inspectLayout(container: HTMLElement, targets: readonly LayoutTarget[] = []): LayoutDiagnostic[] {
  const diagnostics: LayoutDiagnostic[] = [];
  if (container.clientWidth === 0 || !container.getClientRects().length) return diagnostics;
  const containerWidth = container.clientWidth;

  for (const { nodeId, element, minWidth, allowHorizontalScroll } of [{ nodeId: "root", element: container }, ...targets]) {
    if (!container.contains(element) || !element.getClientRects().length) continue;
    const actualWidth = element.clientWidth;
    // Ignore a one-pixel discrepancy from rounded layout measurements.
    if (!allowHorizontalScroll && element.scrollWidth > actualWidth + 1) {
      diagnostics.push({ code: "HORIZONTAL_OVERFLOW", nodeId, containerWidth, actualWidth, requiredWidth: element.scrollWidth });
    }
    if (minWidth !== undefined && minWidth <= containerWidth && actualWidth + 1 < minWidth) {
      diagnostics.push({ code: "INSUFFICIENT_WIDTH", nodeId, containerWidth, actualWidth, requiredWidth: minWidth });
    }
  }
  return diagnostics;
}
