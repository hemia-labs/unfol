import { createLayoutStyles, type LayoutOptions } from "@unfol/runtime/layout";
import type { ReactComponentDefinition } from "./index";

/** Register with the corresponding Stack and Grid contracts from @unfol/core. */
export function createReactLayoutComponents(options?: LayoutOptions) {
  const styles = createLayoutStyles(options);
  function component(name: keyof typeof styles): ReactComponentDefinition {
    return {
      acceptsChildren: true,
      render: ({ children }) => <div style={styles[name]}>{children}</div>,
    };
  }
  return { Stack: component("Stack"), Grid: component("Grid") };
}
