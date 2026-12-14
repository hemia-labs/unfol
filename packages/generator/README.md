# @unfol/generator

Generate views with a host-supplied model adapter or check a saved view against a catalog without calling a model.

```ts
import { createStarterCatalog, validateSavedView } from "@unfol/generator";

const result = validateSavedView(
  { schemaVersion: "1.2", root: { type: "Metric", props: { label: "Orders", value: 3 } } },
  { catalog: createStarterCatalog(), dataShape: {} },
);
if (!result.ok) throw new Error(result.message);
```

See the [installation guide](https://github.com/hemia-labs/unfol/blob/main/PACKAGES.md) and [provider example](https://github.com/hemia-labs/unfol#generate-a-view).
