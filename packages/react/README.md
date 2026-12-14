# @unfol/react

Render Unfol views using React 18.2 or 19 and your application's component registry.

```tsx
import { UnfolView } from "@unfol/react";
import { createReactLayoutComponents } from "@unfol/react/layout";

const components = createReactLayoutComponents();
const spec = { schemaVersion: "1.2", root: { type: "Section", props: { title: "Orders" } } };

export function Example() {
  return <UnfolView spec={spec} components={components} />;
}
```

Install React in the host and use matching React types for TypeScript.
See the [installation guide](https://github.com/hemia-labs/unfol/blob/main/PACKAGES.md).
