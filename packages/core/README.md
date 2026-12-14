# @unfol/core

Define a catalog and validate JSON views without a renderer or model provider.

```ts
import { validateSpec } from "@unfol/core";

const result = validateSpec({
  schemaVersion: "1.2",
  root: { type: "Metric", props: { label: "Orders", value: 3 } },
});
if (!result.ok) throw new Error(result.diagnostic.code);
```

The package version and JSON schema version evolve separately.
See the [installation guide](https://github.com/hemia-labs/unfol/blob/main/PACKAGES.md) for local tarballs and compatible versions.
