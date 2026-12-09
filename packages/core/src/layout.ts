import type { ComponentContract } from "./catalog";

/** Register these names alongside the corresponding renderer implementations. */
export const layoutContracts = {
  Stack: {
    description: "Places blocks in reading order, each on its own full-width row. Use for filters, summaries and wide content.",
    acceptsChildren: true,
  },
  Grid: {
    description: "Groups compact items of similar importance in equal columns. Columns wrap based on available space. Place full-width content in its own Stack row.",
    acceptsChildren: true,
  },
} as const satisfies Record<string, ComponentContract>;

export type LayoutDiagnostic = {
  code: "HORIZONTAL_OVERFLOW" | "INSUFFICIENT_WIDTH";
  nodeId: string;
  containerWidth: number;
  actualWidth: number;
  requiredWidth: number;
};
