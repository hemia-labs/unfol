import { validateSpec, type UISpec } from "@unfol/core";
import { validateSavedView } from "@unfol/generator";
import { createUnfol } from "@unfol/runtime";
import { createLayoutComponents } from "@unfol/runtime/layout";
import { createStarterCatalog, createStarterComponents } from "@unfol/runtime/starter";
import { MountError } from "@unfol/runtime/view-model";
import { UnfolView, type ReactComponentDefinition } from "@unfol/react";
import { createReactLayoutComponents } from "@unfol/react/layout";
import { zunoComponents } from "@unfol/zuno";
import { zunoComponentDefinitions } from "@unfol/zuno/catalog";

const spec: UISpec = {
  schemaVersion: "1.2",
  root: { type: "Metric", props: { label: "Orders", value: 3 } },
};
const catalog = createStarterCatalog();
if (!validateSpec(spec).ok || !validateSavedView(spec, { catalog, dataShape: {} }).ok) {
  throw new Error("The installed SDK rejected a valid starter view");
}
const dom = createUnfol({ components: { ...createLayoutComponents(), ...createStarterComponents() } });
const components: Record<string, ReactComponentDefinition> = {
  ...createReactLayoutComponents(),
  Button: zunoComponents.Button,
};
if (!dom.mount || !MountError || !UnfolView || !components.Button || !zunoComponentDefinitions.Button) {
  throw new Error("Missing renderer or component export");
}
