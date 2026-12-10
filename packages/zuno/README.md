# ZUNO components for Unfol

Pick the components your agent can compose. Each entry has an Unfol contract
in `@unfol/zuno/catalog` and a matching React implementation in `@unfol/zuno`.
The catalog entry point can be imported on the server without loading React.
The package includes `Section`, `Button`, `TextField`, `Filter`, and `Table`.

## Choose components

Add `@unfol/zuno` alongside `@unfol/react` in your workspace app. For a local
tarball, build the workspace and run `pnpm --filter @unfol/zuno pack`.
Use matching Unfol workspace versions for the dependencies of that tarball.
The example also imports the `Catalog` type from `@unfol/core`.

```tsx
import type { Catalog } from "@unfol/core";
import { UnfolView, type ReactComponentDefinition } from "@unfol/react";
import { zunoComponentDefinitions } from "@unfol/zuno/catalog";
import { zunoComponents } from "@unfol/zuno";

const catalog: Catalog = {
  editableViews: true,
  components: {
    Section: zunoComponentDefinitions.Section,
    Filter: zunoComponentDefinitions.Filter,
    StationStatus: { props: { text: { type: "string", required: true } } },
  },
  actions: {},
};

const components = {
  Section: zunoComponents.Section,
  Filter: zunoComponents.Filter,
  StationStatus: {
    render: ({ props }) => <p role="status">{String(props.text)}</p>,
  },
} satisfies Record<string, ReactComponentDefinition>;

// Pass this catalog to the Generator too.
export function StationView({ spec }: { spec: unknown }) {
  return <UnfolView catalog={catalog} components={components} spec={spec} />;
}
```

To use your own implementation under a ZUNO name, register it under that name
and keep its contract in sync. A `Filter` or `TextField` should bind `value` to
`state` so it is editable. `Filter` emits `change` after writing the new value
and `Button` emits `press`. Connect these events to actions registered by your app.

## Styles

Add the ZUNO theme and package source paths to your Tailwind CSS v4 stylesheet.

```css
@import "@unfol/zuno/theme.css";
@import "tailwindcss";
@import "@unfol/zuno/styles.css";
```

If your app already imports a ZUNO-compatible theme, use that in place of
`@unfol/zuno/theme.css`. Keep the `styles.css` import so Tailwind can find the
package's utilities. The theme and stylesheet are explicit CSS imports.

The packaged ZUNO primitives and theme are distributed under the
[ZUNO MIT license](./LICENSE). Button, Native Select, Table and the theme use
the versions already installed in the Unfol playground. Card and Input come
from [ZUNO c79f702](https://github.com/zuno-ui/zuno/tree/c79f70284d3f412635c5d7db4a0e9f75866d3177/registry/ui).
