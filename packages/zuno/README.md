# ZUNO components for Unfol

Pick the components your agent can compose. Each entry has an Unfol contract
in `@unfol/zuno/catalog` and a matching React implementation in `@unfol/zuno`.
The catalog entry point can be imported on the server without loading React.
The package covers layout, forms, summaries and feedback.

## Choose components

Install `@unfol/zuno` with the matching `@unfol/react` adapter, React and React DOM.
See the [installation guide](https://github.com/hemia-labs/unfol/blob/main/PACKAGES.md)
for the complete set of local tarballs and supported peers.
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

All registered components accept an optional `className` for classes available
in the host stylesheet. The spec describes serializable props and registered
events. React refs, callbacks and render overrides belong to the host.

| Component | Required properties | Optional properties and events |
| --- | --- | --- |
| `Stack` | — | Children, `direction` (`vertical`, `horizontal`), `gap`, `align` (`start`, `center`, `end`, `stretch`), and `justify` (`start`, `center`, `end`, `between`, `around`) |
| `Grid` | — | Children, `columns` (`auto`, or `"1"` through `"6"`), `gap` |
| `Section` | `title` | Children, `description`, `headingLevel` (`h1`–`h6`, defaults to `h2`) |
| `Text` | `text` | `variant` (`body`, `muted`, `lead`, `small`, `caption`, `code`, `blockquote`, `h1`–`h4`) |
| `Badge` | `label` | `variant` (`default`, `secondary`, `outline`, `destructive`) |
| `Alert` | `title` | `description`, `variant` (`default`, `success`, `warning`, `info`, `destructive`) |
| `Button` | `label` | `disabled`, `loading`, `size` (`default`, `sm`, `lg`, `icon`), `variant` (`default`, `secondary`, `outline`, `destructive`, `ghost`, `link`), `press`, `type` (`button`, `submit`) |
| `TextField` / `Input` | `label` | Shared text input props, native `type`, string `min`, `max`, `step`, `pattern`, `submit` on Enter outside a form |
| `Textarea` | `label` | Shared text input props, `rows` (defaults to 4), `cols`, `wrap` (`soft`, `hard`, `off`) |
| `Filter` | `label`, string `options` | Shared selector props |
| `Select` | `label` | Shared selector props, `options` with string `label` and `value`, and `groups` with a `label` and their own `options` |
| `Checkbox` | `label` | Shared field props, `checked`, `defaultChecked`, `indeterminate`, `readOnly`, `value`, `uncheckedValue` |
| `Table` | `label`, `columns` or `columnDefinitions`, and `rows`, a repeat template, or `TableRow` children | `density`, `caption`, `emptyMessage`, `containerClassName`, sorting, selection and pagination |
| `Metric` | `label`, numeric `value` | `unit`, `comparison`, `trend` text, `trendDirection` (`up`, `down`, `flat`), `trendSentiment` (`positive`, `negative`, `neutral`) |

The catalog also registers:

- Layout and navigation: `Card`, `Separator`, `Heading`, `Tabs`, `Accordion`, `Collapsible`, `Carousel`, `Link` and `Pagination`.
- Detail and contextual UI — `Dialog`, `Drawer`, `AlertDialog`, `Popover`, `Tooltip` and `DropdownMenu`.
- Forms and selection — `Form`, `Field`, `Combobox`, `Radio`, `Switch`, `Slider`, `Toggle`, `ToggleGroup` and `ButtonGroup`.
- Media and feedback — `Image`, `Avatar`, `Progress`, `Skeleton`, `Spinner` and `Empty`.

`Tabs` pairs its `tabs` entries with child panels in the same order. It keeps
panels mounted so switching tabs preserves their controls. Use `variant`,
`shape` and `indicatorPosition` for the tab style. `Popover`, `Tooltip`,
`DropdownMenu` and `Combobox` accept `side`, `align` and `sideOffset`.
A `Slider` uses `value` for one thumb or at least two numbers in `values` for a range. Set
`thumbLabels` to name the range endpoints, and `showValue` to show the current value.

Bind the `open`
prop of a `Drawer` or `Dialog` to the boolean it should update on close.
Use `on: { press: { action: "state.set", setState: { path: "state.open",
value: true } } }` on a sibling button to open it. Declare `open: false` in
`state` for one drawer per view or `repeat.state` for one drawer per record.

Set `layout: "sections"` on a `Card`, `Dialog` or `Drawer` to give its
content an explicit structure. Use the corresponding `Header`, `Content`
and `Footer` children. A `Dialog` or `Drawer` keeps its accessible title
and optional description above those children. `AlertDialog` supplies
explicit confirm and cancel actions. Wire its `confirm` and `cancel` events
and bind `open` to keep the overlay and local state in sync.

## Compose tables and forms

`Table.columns` lists record keys. Choose `columnDefinitions` with
`{ field, label, align? }` when the header needs its own display label or
alignment. Bind `rows` for plain cell values. For custom cells, use
`TableRow` children or a `TableRow` repeat template, and use `TableCell`
for each column. Cells can render bound `text` or `number`, or hold
components such as a badge and a detail button.

Set `sortable` on the table or on individual column definitions. Bind
`sortBy` and `sortDirection` to state when a host action needs the sort,
and use the `sort` event to read the updated values. Set `pageSize` for
local pagination, with optional editable `page` and `pageChange` event.
Set `selectable` with a stable `rowKey` on plain rows, or use the existing
repeat key on custom rows. Bind `selectedRows` to an array of strings if
another component needs the selection. `BulkActionsBar` can bind to that
same array and clear it. Sorting and paging preserve state in keyed repeated rows.

`Combobox` searches its labeled options. Bind its editable `value` to
state and handle `change` when the user selects an option. It emits the
option value through the binding and displays its label in the control.
For a filter with an explicit “all” option, pair `showClear` with
`clearValue` set to that option's value. Localize `clearLabel` and
`triggerLabel` for the two icon buttons.

`Input`, `Textarea`, `Filter`, `Select`, `Combobox`, `Checkbox`,
`Radio` and `Switch` accept `checks`, `validateOn`, `helpText` and
`errorMessage`. Use `checks` for `required`, `email`, `minLength`,
`maxLength`, `min` or `max`. The four limit rules use `args.limit`.
Each rule supplies its own `message`. Choose `change`, `blur` or
`submit` for when to reveal errors.

```json
{
  "type": "Input",
  "props": {
    "label": "Note",
    "validateOn": "submit",
    "checks": [
      { "type": "required", "message": "Enter a note." },
      { "type": "minLength", "args": { "limit": 4 }, "message": "Use at least 4 characters." }
    ]
  },
  "bind": { "value": "state.note" }
}
```

Place the controls and a `Button` with `type: "submit"` inside a `Form`.
Wire the save or validation action to `Form.on.submit`. An invalid field
blocks the event and receives focus. An input outside a form can wire its
own `submit` event to Enter. Keep server validation for actions that
persist a draft.

## Use the ZUNO registry

The adapter registers the 78 components in the [ZUNO gallery](https://zunoui.dev/components),
including the controls, layouts, navigation, feedback and overlays. `Select`
and `NativeSelect` share the native implementation. Use `SelectMenu` for
the popup-select primitive. `Calendar`, `DatePicker` and `DateRangePicker`
store dates as `YYYY-MM-DD` strings. A date range stores `from` and `to` keys
with empty strings for unselected ends.

Use `GridItem.span` to give a child more columns when space allows.
`Accordion` can take `AccordionItem` children containing forms or other
interactive content. It still accepts text-only `items`.

`Stack` defaults to vertical. A horizontal stack wraps when controls run out
of space. `Grid.columns` sets a maximum and lets the grid use fewer columns
when the container is narrow. Both accept the `gap` tokens `none`, `sm`,
`md`, `lg` and `xl`, with a 1rem gap when omitted.

Shared field props are `disabled`, `name`, `required` and `invalid`.
Text inputs also accept `value`, `defaultValue`, `placeholder`, `readOnly`,
`autoComplete`, `inputMode`, `minLength` and `maxLength`. Selectors also
accept `value`, `defaultValue`, `placeholder`, `multiple`, `values`,
`defaultValues`, `size`, `autoComplete` and `disabledOptions`.

Bind `value` or `checked` to state to keep changes in the view. For multiple
selection, set `multiple` and bind `values` to an array in state. The
`defaultValue`, `defaultValues` and `defaultChecked` props initialize local
controls without a binding. Fields emit `change`, `focus` and `blur` and
write bound state before emitting `change`. Register actions in your app and
wire them in the spec. Use schema 1.2 to validate nested option records.

When a string prop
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
The added navigation, overlay, feedback and selection primitives use
[ZUNO fc35a71](https://github.com/zuno-ui/zuno/tree/fc35a71664437e81696142eef53d106fb5133d26/registry/ui).
