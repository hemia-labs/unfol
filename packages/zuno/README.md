# ZUNO components for Unfol

Pick the components your agent can compose. Each entry has an Unfol contract
in `@unfol/zuno/catalog` and a matching React implementation in `@unfol/zuno`.
The catalog entry point can be imported on the server without loading React.
The package covers layout, forms, summaries and feedback.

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
and keep its contract in sync.

## Components and properties

Properties are required unless marked optional. Editable values should bind to
`state`. Use schema 1.2 to validate nested data such as option records.

| Component | Properties | Children or events |
| --- | --- | --- |
| `Stack` | Optional `direction` (`vertical`, `horizontal`), `gap`, `align` (`start`, `center`, `end`, `stretch`), and `justify` (`start`, `center`, `end`, `between`, `around`) | Children in reading order |
| `Grid` | Optional `columns` (`auto`, or `"1"` through `"6"`) and `gap` | Children in responsive columns |
| `Section` | `title`, optional `description` | Children |
| `Text` | `text`, optional `variant` (`body`, `muted`) | — |
| `Badge` | `label`, optional `variant` (`default`, `secondary`, `outline`, `destructive`) | — |
| `Alert` | `title`, optional `description` and `variant` (`default`, `success`, `warning`, `info`, `destructive`) | — |
| `Button` | `label`, optional `disabled` and `variant` (`default`, `secondary`, `outline`, `destructive`) | `press` |
| `TextField` | `label`, editable string `value`, optional `placeholder` and `disabled` | — |
| `Textarea` | `label`, editable string `value`, optional `placeholder` and `disabled` | — |
| `Filter` | `label`, string `options`, editable string `value` | `change` |
| `Select` | `label`, `options` with string `label` and `value`, editable string `value`, optional `placeholder` and `disabled` | `change` |
| `Checkbox` | `label`, editable boolean `checked`, optional `disabled` | `change` |
| `Table` | `label`, `columns` containing field names, `rows` containing records, optional `emptyMessage` | — |
| `Metric` | `label`, numeric `value`, optional `unit` | — |

`Stack` defaults to vertical. A horizontal stack wraps when controls run out
of space. `Grid.columns` sets a maximum and lets the grid use fewer columns
when the container is narrow. Both accept the `gap` tokens `none`, `sm`,
`md`, `lg` and `xl`, with a 1rem gap when omitted.

`Filter`, `Select` and `Checkbox` write state before emitting `change`.
Register actions in your app and wire them in the spec. When a string prop
declares allowed values, the Generator exports them as a JSON Schema `enum`
and the renderer checks the resolved value. A data binding for a variant
must declare values contained in that prop's contract.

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
the versions already installed in the Unfol playground. The other primitives come
from [ZUNO c79f702](https://github.com/zuno-ui/zuno/tree/c79f70284d3f412635c5d7db4a0e9f75866d3177/registry).
