# @unfol/runtime

Mount an Unfol view in a browser using the DOM renderer and starter components.

```ts
import { createUnfol } from "@unfol/runtime";
import { createStarterComponents } from "@unfol/runtime/starter";

const runtime = createUnfol({ components: createStarterComponents() });
const view = runtime.mount("#app", {
  schemaVersion: "1.2",
  root: { type: "Metric", props: { label: "Orders", value: 3 } },
});
```

Provide a container with `id="app"`. See the [installation guide](https://github.com/hemia-labs/unfol/blob/main/PACKAGES.md) and [custom component example](https://github.com/hemia-labs/unfol#mount-a-view).
