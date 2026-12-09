import { createLayoutStyles, layoutContracts, type LayoutOptions } from "@unfol/runtime/layout";
import type { ReactComponentDefinition } from "./index";

/** Register with the corresponding layout contracts from @unfol/core. */
export function createReactLayoutComponents(options?: LayoutOptions) {
  const styles = createLayoutStyles(options);
  function component(name: keyof typeof styles): ReactComponentDefinition {
    return {
      ...layoutContracts[name],
      render: ({ children }) => <div style={styles[name]}>{children}</div>,
    };
  }
  const Section: ReactComponentDefinition = {
    ...layoutContracts.Section,
    render({ props, children }) {
      const title = String(props.title);
      return <section aria-label={title} style={styles.Stack}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        {children}
      </section>;
    },
  };
  return { Stack: component("Stack"), Grid: component("Grid"), Section };
}
