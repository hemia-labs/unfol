import type { ComponentContract } from "./catalog";

/** Register these names alongside the corresponding renderer implementations. */
export const layoutContracts = {
  Stack: {
    description: "Places children in reading order, one full-width row each. Use for a sequence of controls, content and actions, or to arrange several independent sections.",
    acceptsChildren: true,
  },
  Grid: {
    description: "Groups compact peers, such as summary metrics, into equal columns that wrap at narrow widths. Give comparisons, tables and editors their own full-width row in a Stack or Section.",
    acceptsChildren: true,
  },
  Section: {
    description: "Groups controls and content for one named task or topic. Its title is a visible heading and its children are stacked in reading order. Place controls directly before the content they affect.",
    props: { title: { type: "string", nonBlank: true, required: true } },
    acceptsChildren: true,
    layout: { preferredWidth: "full" },
  },
} as const satisfies Record<string, ComponentContract>;

/** Include in the catalog when offering the shared layout components. */
export const layoutGuidance = [
  "Choose the primary component for the user's task and give it the space it needs. Place secondary metrics in a Grid only when they help that task.",
  "Use one Section per meaningful group and a short title that describes the task or subject. Use Stack for sequence where an extra heading is unnecessary.",
  "For a comparison, present the requested dimensions together in one view of the shared records. Place the filters that control it immediately before it.",
  "For exception review, put the exception list or table first among data views. Bind it to the scoped records from the host and show the reason for each exception.",
  "For editing, group the named record's editable fields with its action. Follow the catalog's state bindings and exposed actions. Keep field and action order readable at narrow widths.",
] as const;

export type LayoutDiagnostic = {
  code: "HORIZONTAL_OVERFLOW" | "INSUFFICIENT_WIDTH";
  nodeId: string;
  containerWidth: number;
  actualWidth: number;
  requiredWidth: number;
};
