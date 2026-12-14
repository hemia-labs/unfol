<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/unfol-logo-dark.svg">
    <img src="assets/brand/unfol-logo.svg" alt="Unfol" width="480">
  </picture>
</h1>

<p align="center"><strong>Interactive views for apps and AI agents.</strong></p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#mount-a-view">Mount a view</a> ·
  <a href="#generate-a-view">Generate a view</a>
</p>

Unfol is an open-source TypeScript runtime that turns JSON specifications into interactive views using your application's components and actions.

An agent can [generate a view spec from a prompt](#generate-a-view), and the Unfol Generator validates it against your application's catalog. You can also write specs by hand or reopen saved views with fresh data. Once mounted, views handle interactions locally through registered actions.

## Status

The web runtime is an early prototype. It supports nested components, state and data bindings, registered actions, data patches, and independent view lifecycles. The first-party Generator validates model proposals against a host catalog. The Fevex playground can save those specs as artifacts and reopen interactive dashboards from chat history. The SDK is available as workspace builds and [local npm tarballs](PACKAGES.md). The first public npm release is pending.

## Quick start

### Start an independent app

With Node 24, pnpm 10.33.1 and dependencies installed in this checkout (`pnpm install --frozen-lockfile`), create a project in a new or empty directory:

```sh
pnpm create:app ../my-unfol-app
cd ../my-unfol-app
pnpm dev
```

From an already empty directory you can also run `node /path/to/unfol/scripts/create-app.mjs .`. Open the printed development URL and edit `view.json`. The browser validates your JSON against the project's catalog and previews it on save. Try typing in the scratchpad and clearing it. The scaffold includes local SDK tarballs, a lockfile and ZUNO components, so the resulting project works independently of this checkout and Fevex.

To generate a view, choose a [model provider](#choose-a-model-provider). The default uses [Codex CLI](https://developers.openai.com/codex/cli/). After `codex login`, run this in a second terminal in your new project.

```sh
pnpm generate "Build a conference signup with a name field, a session selector and a notes area."
```

Generation replaces `view.json` after validation. Manual and generated views use the same `catalog.mjs` and React renderer. The [starter guide](starters/web/README.md) explains how to extend the catalog or change providers. Run `pnpm build` inside the new project to export a static site.

### Run the SDK playground

Use the Node.js version in [`.nvmrc`](.nvmrc) and pnpm 10.33.1, as pinned in [`package.json`](package.json).

```bash
git clone https://github.com/hemia-labs/unfol.git
cd unfol
pnpm install --frozen-lockfile
pnpm dev
```

Open the [playground](http://localhost:5183/) to start with Orders.

| Example | Route | Try it |
| --- | --- | --- |
| Orders | `/orders/` | Filter sample orders by status. |
| Agent workspace | `/agent/` | Generate a sales view, inspect its data sources and edit blocks by ID. |
| ERP Review with Fevex | `/erp-review/` | Start the [Fevex demo API](#review-erp-orders-with-fevex-and-zuno), review assignments, and save the review as a reusable tool. |

## Mount a view

Give your browser app a `<div id="app"></div>` and run this example in a workspace package that depends on `@unfol/runtime`.

```ts
import { createUnfol, defineComponent } from "@unfol/runtime";

const Heading = defineComponent({
  props: { text: { type: "string" } },
  mount({ props }) {
    const element = document.createElement("h1");
    element.textContent = String(props.text);
    return { element };
  },
});

const runtime = createUnfol({ components: { Heading } });
const view = runtime.mount("#app", {
  schemaVersion: "1.0",
  root: { type: "Heading", props: { text: "My orders" } },
});
```

Use `view.unmount()` when the host screen closes. The [interactive search example](apps/playground/src/search-core.ts) shows how an input writes to `state.query`, a button dispatches a host action, and `view.updateData()` updates a table bound to `data.orders`.

### Run queries on open and filter changes

In schema 1.2, declare a registered read in the top-level `queries` array. This fragment runs `searchBooks` on mount, then again whenever `state.term` changes.

```json
{
  "state": { "term": "" },
  "queries": [{ "query": "searchBooks", "args": { "term": { "from": "state.term" } } }]
}
```

Register its description, argument shapes, result shape, initial value and output key in `catalog.queries.searchBooks`. Create the host with `createQueryHost({ searchBooks })` from `@unfol/core` and pass it as `queries` to `createUnfol` or `UnfolView`. Each handler receives its arguments and an `AbortSignal` as `(args, { signal })`. The generator and the saved-view validator use the same catalog to check the declaration.

If the output key is `books`, bind rows to `data.books` and conditions to `data.booksStatus`. Each read owns both keys. The runtime publishes the typed initial value during `loading` and on `error`. A successful empty array produces `empty`. Other successful results produce `ready`. A state patch that changes several arguments starts one read. Old responses are ignored even if the handler finishes after cancellation. Reopening the view or accepting a new spec starts fresh reads.

Try the [standalone library example](starters/web/README.md#try-reactive-queries).

## Generate a view

`createGenerator(complete)` in `@unfol/generator` accepts a model adapter that returns a JSON object or string. Call the returned `generate` function with `prompt`, `schemaVersion: "1.0"`, `catalog`, and `dataShape`. The result contains either a validated `spec` or a diagnostic with `MISSING_CAPABILITY`, `INVALID_SPEC`, or `MODEL_ERROR`. The catalog describes the host's registered components and actions. Current data stays with the host and is supplied when mounting the view or applying a patch.

Set `required: true` on a prop contract in the Generator catalog and the host component registry when a component needs that prop to render. A literal in `props` or a valid entry in `bind` satisfies the requirement. The Generator also checks supplied table columns against literal rows, state rows, or the declared shape of host data.

### Choose a model provider

The standalone starter and the playground agent share [Node adapters](starters/web/providers.mjs). Choose a provider in the shell that launches the command. The examples use the same catalog and validation path. No provider packages or keys are needed to render an existing view.

| Provider | Setup | Start the playground from the repository root |
| --- | --- | --- |
| Codex CLI (default) | Install the CLI and run `codex login` | `pnpm dev` |
| [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create/) | Export `OPENAI_API_KEY` | `UNFOL_PROVIDER=openai UNFOL_MODEL=gpt-5-mini pnpm dev` |
| [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create) | Export `ANTHROPIC_API_KEY` | `UNFOL_PROVIDER=anthropic UNFOL_MODEL=claude-sonnet-4-6 pnpm dev` |

Use a model available to your account. OpenAI requires a model that supports JSON mode. Restart the local server to switch providers. In a [generated project](starters/web/README.md#generate-a-new-view), use the same variables with `pnpm generate`. Keep credentials in the Node process environment. Never use a `VITE_` prefix for keys or put them in the view or host data.

### Generate from catalogs and registered queries

Start the playground with your chosen provider and open the [Agent workspace](http://localhost:5183/agent/).
Ask for “Just the total for Norte in MXN” or “Compare the branches in a monthly table with a branch selector”.
The local playground server sends the prompt and contract to the configured provider. Follow-up edits can include the current specification. The model chooses the components and declares the sales query in JSON. Unfol validates the proposal and the host supplies the sample totals. Changing a generated filter runs the query locally.
Describe a follow-up edit to the current view, or choose **start a new view** for another request. Only the server selects the provider and model. A failed request never switches providers automatically.

- `createStarterCatalog({ components, actions })` starts with `Section`,
  `Stack`, `Grid`, `Table`, `BarChart`, `Metric`, `Filter`, `TextField`
  and `Button`. Supply a contract under the same name to override it.
  `createStarterComponents()` from `@unfol/runtime/starter` provides native
  DOM components. A host can register its own implementations for the same
  contracts, including React components.
- `prepareGeneration(request)` derives a prompt, a JSON Schema for the view
  and argument schemas for the registered read queries. Catalog-driven 1.2
  generation requires a view ID and unique block IDs in the document.
  Register handlers on the host and send its authorized `dataCatalog` in the
  generation request.
  `fields` describes host data and nested fields. Each `queries` entry names
  its arguments, result shape and distinct top-level `output` key.
- The adapter receives the prepared request as its third argument with the
  starter catalog, any catalog with `editableViews: true`, or a
  `dataCatalog`. Map provider tool calls to
  `context.runQuery(name, args)`. Unfol checks the arguments and the result,
  projects object results with declared properties to those fields, and
  gives the adapter a binding such as `data.sales`. The host handler
  reads and aggregates the authorized records. Mount the generated spec
  with the returned `data` merged into the host's existing data. Bindings
  to declared query outputs become valid after the query succeeds.

```ts
const generate = createGenerator(async (request, repair, context) => {
  // The host's adapter maps the prepared prompt, schema and query tools
  // to its provider and sends registered tool calls to context.runQuery.
  return model.complete(context ?? prepareGeneration(request), repair);
}, { queries: { "sales.monthlyByBranch": readMonthlySales } });

const result = await generate({ prompt, schemaVersion: "1.2", catalog, dataShape, dataCatalog });
if (result.ok) {
  runtime.mount("#view", result.spec, { data: { ...hostData, ...result.data } });
}
```

For progressive generation, return an async iterable of complete, cumulative
specs from the adapter and pass `onPreview` to `createGenerator`. Each frame
passes the same validation before the callback receives it with its data.
Display previews in an inert container and commit the returned result when
generation finishes successfully. Mount each preview with the spec and data from
that frame so a later query can supply new bindings.

### Declare a query over a collection

Register collections in `catalog.collections` and share that catalog between the
Generator and the Runtime. Each collection describes what a row represents.
Declare scalar fields with their types, units where applicable, and allowed
operations (`filter`, `group`, `sum`). The collection separately grants
`count`, `sort` and `limit`.

```json
{
  "name": "topProducts",
  "collection": "sales",
  "filters": [{ "field": "branch", "op": "eq", "value": { "from": "state.branch" } }],
  "groupBy": [{ "field": "product", "as": "label" }],
  "measures": [{ "op": "sum", "field": "amount", "as": "value" }],
  "orderBy": [{ "field": "value", "direction": "desc" }],
  "limit": 5
}
```

Put this entry in the spec's `queries` array and declare a valid initial
`state.branch`. Bind the selector to `state.branch` and the chart and table to
`data.topProducts`. The aliases satisfy the chart's `label` and `value` fields
and give the table two columns. Both displays use the same result.

Filters combine with AND. Use `eq` or `ne` on any filterable field, or
`gt`, `gte`, `lt` and `lte` on filterable numbers and strings. Queries
return one row per group, or one totals row when there are only measures.
`count` counts matching rows. Sorting uses the projected fields and runs before
the limit. The runtime publishes progress under `data.topProductsStatus` and
reruns the query when a bound filter changes.

Pass a collection executor as the second argument to
`createQueryHost(registeredHandlers, executeCollection)` from `@unfol/core`.
The executor receives the collection query with literal filter values and an
abort signal. The playground passes authorized sample rows to
`executeInMemoryQuery`. An ERP host can send the plan to its backend, which
validates the plan against the session's collection catalog and applies the
session's row permissions before aggregating. Existing registered queries
continue to use `{ "query": "...", "args": { ... } }`.

### Edit blocks by ID

Use schema 1.2 with a document ID and unique IDs for the blocks you name.
`prepareViewEdit({ ...request, spec, baseRevision })` prepares a prompt and
schema for a model to propose `move`, `add`, `remove` or `replace` operations. Capture
the revision before contacting the model and submit its batch to the same
editor used for mouse or keyboard edits.

```ts
const editor = createViewEditor(spec, next => view.updateSpec(next));
const edit = editor.apply({
  baseRevision: editor.revision,
  operations: [{ op: "move", id: "note", parentId: "analysis" }],
});
if (edit.ok) editor.undo(edit.revision);
```

Pass `beforeId` on a move or add to insert before a sibling. An omitted
anchor appends the block. Give each new block an ID. Replacement keeps
the ID of the block it replaces. One successful batch
advances the revision once, as does undo. The commit callback must run
synchronously and throw if the host rejects the proposed spec. A stale
batch or rejected commit leaves the accepted revision available.
An edit can also include the revised `queries` array and `state` declarations.
The editor commits them with the block operations in one revision. Omit either
section to keep its current declarations. Compatible live state, including an
active branch filter, survives the revision.
Edits address the static view tree. Bind form drafts to Unfol `state`
to preserve their values when moving an editor across parents.

`inspectView(editor.spec, result.sources)` lists each block's binding paths
and the registered queries that populated them. Read `editor.lastRejection`
to show a rejected edit's diagnostic. The playground inspector also accepts
drag-and-drop and keyboard moves into static containers whose catalog contract
declares `acceptsChildren`, including nested host components. Repeated templates
can be inspected. Their instances are addressed by record keys at runtime.

## Render a view with React

The optional `@unfol/react` workspace package renders Unfol specs in the
application’s React tree. The host registers its components and actions.
Use `defineReactComponent` to declare each component’s props and events
and return host elements from its `render` callback. Use `writeBinding` to
write an editable prop to view state and `emit` to dispatch a spec event.

Pass the spec, components, and actions to `<UnfolView />`. Supply current
host data through its `data` prop. Update it with a new object containing
all data fields used by the spec. A new spec object with the same schema
1.2 document ID revises the mounted view. Other spec changes start a new view. Components keep
their React identity during data updates, including the sample input’s focus.

See the [React search example](apps/playground/src/react-demo.tsx) and
its [browser tests](e2e/react-adapter.spec.ts).

### Use ZUNO components in React

The optional [`@unfol/zuno` package](packages/zuno) provides matching
contracts and React implementations for selected ZUNO controls. Choose the
entries you want and register them alongside your app's own components.
The [package guide](packages/zuno/README.md) shows the catalog, renderer and
Tailwind configuration.

### Change local state from an event

With schema 1.2, wire a declared event to `state.set` to assign a string,
number or boolean to an existing field of the same type. This uses the state
of the current view or repeated row and needs no host action registration.

```json
{
  "press": {
    "action": "state.set",
    "setState": { "path": "state.detailOpen", "value": true }
  }
}
```

Declare `detailOpen: false` in the same scope and bind an overlay's `open`
prop to `state.detailOpen`. The overlay can close by writing its editable
binding through the runtime. The component contract can restrict the actions
allowed on an event, including `state.set`.

### Copy a row and update several fields together

In schema 1.2, a `state.patch` event validates and commits a group of assignments together. In this repeated row, pressing the button copies the record and its ID, clears the draft and opens a shared detail panel.

```json
{
  "press": {
    "action": "state.patch",
    "patch": {
      "scope": "view",
      "set": {
        "state.person": { "from": "item" },
        "state.selectedId": { "from": "item.id" },
        "state.note": "",
        "state.open": true
      }
    }
  }
}
```

Declare the destinations in the initial state with their expected types. Each assignment takes a string, number, boolean or a `from` binding. Objects and arrays read through a binding are copied. Every source reads the values from before the interaction, so a batch can swap two values. A missing or incompatible source, an overlapping destination path, or a rejected binding or catalog constraint leaves the previous state intact.

Sources resolve in the event's scope. Inside `repeat`, `item` is the current record, `item.name` is a field on it and `state.note` is that row's draft. Omitting `scope` writes to the same scope. Setting `"scope": "view"` writes all destinations to the top-level state of the mounted view. If the catalog restricts an event with `eventActions`, allow `state.patch` for that event.

A condition on a read-only boolean prop can combine comparisons using nonempty `all` and `any` arrays. Groups can be nested. The following button stays disabled until a record is selected and any required note has been entered.

```json
{
  "conditions": {
    "disabled": {
      "any": [
        { "from": "state.selectedId", "equals": "" },
        { "all": [
          { "from": "state.person.requiresNote", "equals": true },
          { "from": "state.note", "equals": "" }
        ] }
      ]
    }
  }
}
```

The standalone starter includes the [complete table and dialog](starters/web/examples/selection/view.json) and [sample host data](starters/web/examples/selection/host.json).

## Repeat a template over records

Schema 1.1 adds `repeat` to any registered component that accepts children.
The same saved document runs in the native DOM runtime and through `UnfolView`.
The host supplies fresh data and registers the components and actions.

```json
{
  "schemaVersion": "1.1",
  "root": {
    "type": "Group",
    "repeat": {
      "from": "data.records", "key": "uid", "state": { "draft": "" },
      "template": {
        "type": "Group",
        "children": [
          { "type": "Field", "bind": { "label": "data.name", "value": "state.draft" } },
          { "type": "Button", "on": { "press": { "action": "save",
            "args": { "uid": { "from": "data.uid" }, "value": { "from": "state.draft" } }
          } } }
        ]
      }
    }
  }
}
```

The parent renders its static children first. Each repeated template reads one
record through `data` and owns a copy of its initial `state`. Keys are unique
within each collection and can be nonempty strings or finite numbers. Reordering
or refreshing a record preserves its draft. Removing the key disposes its
instance. Adding it again starts a fresh draft. Nested collections have their
own scopes. Only the host's registered actions can run.

Register the array's item shape, including its key field, in the Generator's
`dataShape` and request schema `1.1`. The Generator checks the template's
bindings and action arguments against the item and its local state. Schema
`1.0` views continue to run. React applications that supply an individual row
spec directly can also use the existing `UnfolCollection` helper.

## Compose and revise forms with schema 1.2

Bindings can read nested object fields such as `data.customer.name`. Inside a
`repeat` template, `item.customer.name` reads the current record and
`state.form.draft` reads or edits that record's draft. Declare the initial
state fields and describe nested data fields in the Generator's `dataShape`.

A catalog component can expose read-only boolean props such as `hidden` and
`disabled`. A condition compares a binding with a string, number, or boolean.
Set `negate: true` to invert the comparison. The component applies the result
to its native control. This example enables submission after the user enters
a draft. The repeat template declares `{ form: { draft: "" }, saving: "idle" }`
as its initial state.

```json
{
  "id": "save",
  "type": "Button",
  "conditions": { "disabled": { "from": "state.form.draft", "equals": "" } },
  "on": { "press": {
    "action": "orders.update",
    "status": "saving",
    "args": { "id": { "from": "item.id" }, "draft": { "from": "state.form.draft" } }
  } }
}
```

- **Revisions.** Give the document an `id` and moving siblings unique node
  IDs. Pass a revised spec to `view.updateSpec(next)` in DOM or to the
  `spec` prop on `UnfolView` in React. Siblings retain their identity under
  the same parent and component type. Removing a collection disposes its
  record state. Revisions check new bindings, conditions and action arguments
  against each retained row's current draft. Invalid revisions leave the accepted view active. DOM throws
  the diagnostic and React reports it through `onInvalidSpec`. If a React
  component throws during render or layout effect setup for a revision, the adapter restores the
  last committed view and its Unfol drafts. React can remount host components
  during recovery, so bind drafts that must survive to Unfol state. A change to the data, catalog,
  components or actions retries a rejected spec, including the same spec object.
  DOM hosts can pass `onCleanupError(error, { view, revision })` to
  `createUnfol` through its options. The revision value is `"committed"`
  when retiring old components and `"rejected"` when discarding a proposal.
  The runtime logs cleanup errors by default.
- **Action state.** The optional `status` names a string field in the current
  scope. Bind a status message to that field to show `pending`, `success`,
  `conflict`, or `error`. Each slot accepts one pending submission and
  coalesces a repeated successful submission with identical arguments. An
  event retained across a revision carries its history when it switches
  status fields. For a tracked action the DOM handler receives `(args, view, context)` and
  the React handler receives `(args, context)`. Pass
  `context.idempotencyKey` to the server. Register an action as
  `{ run, cancellable, retryable }` to declare its asynchronous policy. A
  tracked cancellable action receives `context.signal`, which aborts when the
  view or keyed row that dispatched it is disposed. A retryable action reuses its key
  after an uncertain error while that submission is the latest one in its slot
  that may have committed. Set `retryable: false` to start a new submission
  instead. The registered object is the receiver of its `run` method. React
  keeps cancellable work alive while Suspense or Activity only hides the tree,
  and aborts it once the tree is removed. Plain function registrations are not
  cancellable and remain retryable. Tracked arguments support primitives
  (except symbols), plain records, arrays, dates, maps and sets. Record field
  order is ignored. Map and set iteration order is significant. Other
  structured-cloneable types, such as typed arrays, set the slot to `error`
  before dispatch. An error with `code: "CONFLICT"`
  signals a conflict. The backend enforces authorization and deduplication
  and owns recovery across reloads. Receipts for events still present in the
  plan and pending submissions are always retained. The tracker keeps at most
  the 64 most recently retired event identities across the scope, so replacing
  editors cannot grow the history without bound. A receipt that loses every
  event association is discarded, so a new button cannot reuse it.
- **Catalog upgrades.** Give the Generator catalog a `version`. Generated
  1.2 specs record it as `catalogVersion`. Supply the runtime registry or
  React view with `catalog: { version: "forms/2", compatibleVersions: ["forms/1"] }`
  to accept older tools explicitly. Use
  `validateSavedView(spec, { catalog, dataShape, state })` from
  `@unfol/generator` to revalidate a saved tool against today's catalog and
  actions before mounting; pass the same `state` you will mount so a restored
  draft is checked too. This API runs without a model. The host migrates
  breaking changes.
- **Saved tool migrations.** Store saved versions newest first and call
  `openSavedTool(versions, { catalog, dataShape, state, migrations })` before
  mounting. Pass the same `state` you will pass to the Runtime mount so a
  restored draft is validated against the revision that will actually render;
  the helper applies the same clone and shared-memory rules as mounting.
  Generation ignores host restoration state and validates only the catalog
  and data shape.
  Each explicit migration declares `from`, `to`, and a synchronous
  `migrate(spec)` that returns the upgraded spec. The migration receives a
  deep copy, so a failed step cannot alter the stored tool or a sibling
  version that shared nested values. The helper applies schema migrations,
  then validates the catalog version, components, events, and actions. If the
  newest version is incompatible, it recovers the first older version that
  opens and reports `version`, `recovered`, `applied`, and the skipped
  `attempts`. It never dispatches an action or repeats host business work;
  mounting and recovery are separate host decisions. When every version is
  incompatible, the same `attempts` list explains each diagnostic.
  `migrateSpec` from `@unfol/core` exposes the schema step on its own.

  ```ts
  const restoredDraft = { note: "Draft saved before the upgrade" };
  const opened = openSavedTool(storedVersions, {
    catalog,
    dataShape,
    state: restoredDraft,
    migrations: [{
      from: "1.1",
      to: "1.2",
      migrate(spec) {
        return {
          ...spec,
          schemaVersion: "1.2",
          id: "orders-review",
          catalogVersion: "forms/1",
        };
      },
    }],
  });
  if (opened.ok) runtime.mount("#app", opened.spec, { data, state: restoredDraft });
  ```

  Opening an older tool does not change the in-progress revision rules.
  Mount the migrated 1.2 spec first; later `updateSpec` calls with the same
  view ID preserve focus, selection, and drafts, and a rejected revision
  keeps the last accepted view usable.
- **Catalog constraints.** A Generator component can declare
  `constraints: [{ fields: "metrics", records: "readings" }]`. Each entry
  in the string array bound to `metrics` must name a field in the declared
  or literal records. In schema 1.2, declare this rule for table columns
  explicitly. Schemas 1.0 and 1.1 retain their existing Table convention.

### Share a versioned catalog across renderers

Define the serializable metadata as a `Catalog` from `@unfol/core`. Pass the
same object to the Generator, to `createUnfol({ catalog, components, actions })`
and to React's `<UnfolView catalog={catalog} ... />`. Treat the catalog as
immutable and pass a new catalog object when the contract changes. Register the same component
and action names with each renderer. When the catalog includes component
contracts, the registrations only need the renderer's implementation.

A catalog can declare nested property shapes, field constraints, and
`eventActions: { approve: ["maintenance.recordInspection"] }` on a component.
Give the action an `args` shape and an optional `result` shape. The renderers
validate the event wiring and inputs before dispatch. For a 1.2 field list
linked to data, the Generator checks the list and record shapes and the
renderers check the field names against the actual records. A result that fails
validation reaches the host's `onError` and sets a tracked action's status to
`error`. The handler still owns its side effects and how it applies results
to the view. Existing integrations can continue to pass catalog version metadata
only.

The [inspection fixture](apps/playground/tests/contract.tsx) registers a custom
component and action in both renderers. Run its
[conformance tests](e2e/contract.spec.ts) with
`pnpm test:e2e e2e/contract.spec.ts`.

### Compose views for the available width

Add `layoutContracts` from `@unfol/core` to `catalog.components` and register
the matching implementations from `createLayoutComponents()` in
`@unfol/runtime/layout` or `createReactLayoutComponents()` in `@unfol/react/layout`.
Both factories accept the host's CSS lengths for `gap` and `minItemWidth`.
Use `Section` with a short, non-blank `title` to group the controls and content for one
task. It renders a named region with a visible level-two heading and a
full-width row for each child. Use `Stack` for reading order without a heading
and `Grid` for compact peers. The browser fits the columns to the container
while the view keeps its component instances and state.

### Guide the model with the catalog

Pass the serialized catalog to your provider. Include `layoutGuidance` from
`@unfol/core` in `catalog.composition` when you register the layout components,
and append the host's own rules where needed. Use a component's `description`
to explain when to choose it, which data it expects, and which controls or
actions belong with it. Mark full-width content and describe only the
variants the host implements. For example, a comparison can declare
`layout: { preferredWidth: "full", variants: { compact: "Uses tighter spacing in narrow containers." } }`.
The host can apply the compact variant with CSS container queries.
Use `nonBlank: true` on string shapes that must contain text. For a data
binding to such a property, declare the same constraint in `dataShape`.

| User task | Composition | Catalog and data to expose |
| --- | --- | --- |
| Compare | Put the controls and a single full-width comparison in one section. | A comparison of shared records and an array of selectable fields. Bind the array to the picker and comparison and use a field constraint where appropriate. |
| Review exceptions | Give the exception list the main row and show the reason for each entry. | A collection scoped to exceptions, with the reason and only the actions the user is allowed to take. |
| Edit a record | Group the editable fields and save action under the record's heading. | Editable state bindings and an action that receives the record identity and draft values. |

For generation-time checks, call `createGenerator(complete, { inspectLayout })`.
In the callback, render the validated
spec with representative data at your supported container widths, without
dispatching actions. The browser helper `inspectLayout(container, targets)`
from `@unfol/runtime/layout` reports overflow at the view boundary or a named
target, and reports when a target falls below its declared minimum while the
container has room. Use `allowHorizontalScroll` on intentionally scrollable
targets. The provider's second argument on repair contains the validated
`spec` and its `diagnostics`. The Generator validates the new proposal and
runs the check once more, returning `LAYOUT_ERROR` if diagnostics remain or
the preview fails. Opening a saved view and resizing the browser use the same
renderer and do not call the model.

The [responsive layout fixture](apps/playground/tests/responsive-layout.tsx)
uses the same spec, catalog and selection bindings in DOM and React. Run
`pnpm test:e2e e2e/responsive-layout.spec.ts` to exercise resizing and repair.

## Run the Fevex sales dashboard

Use a sibling checkout of `fevex` containing the dashboard integration. Install its Bun workspace dependencies and build its packages following the Fevex setup. Prepare Unfol from this checkout.

```bash
pnpm prepare:fevex ../fevex/examples/nest-api/.fevex/unfol
```

Set `FEVEX_UNFOL_DIR` to the absolute path of that directory when starting `bun run dev:nest` in Fevex with a configured model provider. Run `bun run dev:next` and open the [sales dashboard chat](http://localhost:3000/?agent=sales-dashboard). The demo uses sample monthly sales and stores artifact bytes, message history, and the last loaded month on disk.

In a Fevex checkout with the **Crear vistas** agent, open the
[data views chat](http://localhost:3000/?agent=data-views) to compose a new view
over sales, inventory, or support tickets. The chat saves each view as an
artifact. The session-authorized Nest route runs its queries when you open
the view or change a filter. Ask for a follow-up such as “ahora por mes” to edit
the active view. The model proposes a revision and Unfol applies it to the
same card, preserving compatible live filters. For local composition, sign in to Codex CLI and
set `FEVEX_PROVIDER=codex` and `FEVEX_DEMO_AUTH=1` on the Nest process.

## Review ERP orders with Fevex and ZUNO

The [ERP review example](apps/playground/erp-review/) lives in Unfol's Vite
playground. It uses `@unfol/react` with Button, Native Select, Table, and Alert
Dialog from the [ZUNO registry](https://zunoui.dev/docs). The Fevex Nest demo
provides the existing review and saved-tool endpoints. Fevex owns the drafts,
approval, and simulated ERP writes.

Start the existing Fevex Nest example with the prepared `FEVEX_UNFOL_DIR` above
and set `FEVEX_DEMO_AUTH=1` for its built-in demo identities. From Unfol, run
`pnpm dev` and open [ERP Review with Fevex](http://localhost:5183/erp-review/).
The playground uses `http://127.0.0.1:3001` by default. Set `VITE_FEVEX_API_URL`
before starting Vite to use a different Fevex URL.

1. As **Operator 1**, choose **Review pending orders (simulated)** or **Review with OpenAI**.
   The OpenAI option uses the model and credentials configured on the Fevex server.
   The agent prepares the review and checks the ERP result after confirmation.
   Change an assignee, confirm, and publish the procedure with **Save as tool**.
2. In a second browser session, choose **Operator 2** and run the same tool from
   **Saved tools**. Fevex reuses the saved UI with current orders and makes no model calls.
   The draft survives reloads and can be retried if confirmation fails.

The ZUNO files and their fingerprints are versioned in the playground. To
review and apply an upstream change, run the official CLI from `apps/playground`.

```sh
npx zunoui@0.1.0-alpha.6 diff button --pm pnpm
npx zunoui@0.1.0-alpha.6 update button --pm pnpm
```

Commit the updated files together with `zuno.lock.json`. The registry files
are distributed under the [ZUNO MIT license](apps/playground/ZUNO-LICENSE).

To run the Chromium acceptance suite against the two checkouts, run `pnpm test:e2e:fevex` from Unfol after installing Chromium. Set `FEVEX_REPO` if the Fevex checkout is elsewhere. The suite starts the Fevex demos and the Unfol playground with temporary data and deterministic model gateways. It covers the dashboard and the two-operator ERP flow, including recovery after a failed confirmation and zero model calls when the saved tool is used.

The [Fevex integration workflow](.github/workflows/fevex.yml) runs separately on pushes to `main`. To check a branch before merging, select **Actions → Fevex integration → Run workflow** and choose that branch. Both creating a data view and editing it from chat must pass.

To run the same acceptance check locally, install dependencies in the Fevex checkout at the revision pinned in that workflow. Set `FEVEX_REPO` to the checkout path and run `CI=true pnpm test:e2e:fevex --reporter=list,./e2e-fevex/required-flows-reporter.ts`. The suite uses no API keys.

## Repository layout

| Path | Responsibility |
| --- | --- |
| [`packages/core`](packages/core) | TypeScript types, the versioned JSON schema, and validation. |
| [`packages/runtime`](packages/runtime) | DOM mounting, bindings, action dispatch, data patches, and cleanup. |
| [`packages/generator`](packages/generator) | Provider-neutral generation and validation against host capabilities. |
| [`packages/react`](packages/react) | Optional React renderer, component registration, and view state. |
| [`packages/zuno`](packages/zuno) | Optional ZUNO contracts and React components. |
| [`apps/playground`](apps/playground) | Vite host and runnable examples. |
| [`e2e`](e2e) | Playwright acceptance tests in Chromium. |
| [`e2e-fevex`](e2e-fevex) | Playwright acceptance tests for the Fevex chat integration. |

## Runtime behavior

Each mount copies its initial state with `structuredClone`. Nested edits preserve cycles and shared references in host state. A revision applies default field changes to a retained record with a compatible ID. A new reference to a retained draft resolves to the current draft. New binary views over a retained buffer preserve their offset and length mode. If an empty `DataView` comes from a resizable buffer with no room to grow and the retained buffer could expose more bytes, the runtime rejects the revision because the two length modes are indistinguishable on the source. Within arrays and sets, records are matched by a unique string or finite numeric `id`. Maps use their keys, including unique IDs on record keys. An unmatched reference or one with several live candidates keeps the value supplied by the revision. A revision that would merge distinct map keys or set members is rejected, so the last accepted state remains available. The DOM runtime also snapshots structured host data at mount and on each `updateData()` call. Schema 1.2 requires structured-cloneable data backed by private memory. Both renderers reject shared buffers and views backed by them, including inside collections. React snapshots each incoming data object. Pass a new data object to update a React view. A rejected patch preserves the last accepted snapshot for both rendering and action arguments, even when the host reuses a mutable object. Schemas 1.0 and 1.1 pass a host value by reference if cloning it would lose an opaque object, such as a class instance. Binary values reachable through the own data properties of an opaque object retain their common backing buffer. An action argument can read a field explicitly set to `undefined`. A missing source field raises a validation error.

In schema 1.2 both renderers snapshot structured values passed to `writeBinding`, components and action handlers. An editor can reuse its draft object across writes. When a DOM editor restores a draft during mounting, `writeBinding` validates the edit against all bindings and action arguments in that view or row. Each editor receives the final restored props before the view or newly added row becomes available. An editor inserted by a revision can restore a draft in the proposed state, including when another initializer enables it. If the revision fails, the previous draft and controls remain available. A mount-only component can run its initializer again when it receives new props. Its synchronous restoration runs once per logical editor. A rejected edit leaves the last accepted value available to subsequent actions.

A DOM component can implement `update(props)` to refresh its element in place. When a binding changes on a component that only implements `mount`, the runtime mounts a replacement and moves its Unfol children and keyed rows into it. If the old component throws during cleanup, `onCleanupError` receives the error with `revision: "committed"`.

Give each editable control in a composite mount-only component a stable ID, name or accessible label. The runtime restores focus and selection when the control can be uniquely identified across the replacement.

If a component throws while rendering a data patch, `updateData()` propagates the error and the runtime pauses action dispatch for that view. A successful `updateData()` call retries the pending renders and resumes dispatch. Another mount cannot replace a view in the same container while a mount is already in progress.

Keep component update callbacks focused on rendering. Calls to `updateData()` or `writeBinding()` for that view while a component is updating throw before applying the nested write.

UI specs accept JSON literals with finite numbers and plain objects. They allow up to 64 levels of nesting from the document root, 50,000 JSON values, and 1,000,000 UTF-16 code units across property names and strings. Invalid literals and specs that exceed these limits return `INVALID_SPEC`.

## Development

The [SDK CI workflow](.github/workflows/ci.yml) runs on pull requests and is called by [Package releases](.github/workflows/publish-packages.yml) on pushes to `main`. Its verification and benchmark jobs run with just the Unfol checkout, Node, pnpm and Chromium. You can run the same checks without Bun, a Fevex checkout or a running Fevex API.

```bash
pnpm check:sdk-deps
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:packages
pnpm test:starter
pnpm test:e2e
```

Run `pnpm check:sdk-deps` after installing dependencies. It checks every workspace under `packages/` for Fevex and playground dependencies in manifests, installed production trees and source imports. Core also excludes React and the React adapter. The previous `pnpm check:core-deps` command runs the expanded check.

After `pnpm build`, `pnpm test:packages` checks the five archives in separate npm projects with React 18.2 and 19. Each project runs strict TypeScript and Node checks and exercises ZUNO tooltips and popovers in Chromium. See the [package guide](PACKAGES.md) to keep the verified archives and install them in another app.

`pnpm test:starter` builds the standalone starter and a separate DOM consumer from local tarballs. The consumer installs only Core, Generator and Runtime as direct dependencies. In offline Chromium it validates a simulated model response, rejects an unknown component and dispatches a custom action before and after a data update. The starter also exercises React and ZUNO.

Playwright opens the composition, order search, independent views, React, and keyed collection fixtures directly. Their tests live in [`e2e/`](e2e/).

Run the browser installation command when setting up Playwright for the first time. `pnpm build` produces ESM and TypeScript declarations for the packages and a production build of the playground. Workspace imports resolve to TypeScript source. After a build, `pnpm pack` in a package directory exports the compiled ESM and its declarations.

### Reproduce saved-tool recovery

Run `pnpm test:e2e e2e/saved-tools.spec.ts --trace retain-on-failure` to check migration, draft preservation, invalid revision recovery, and explicit save in both DOM and React. The scenario runs in the playground with a fixed catalog and archived specs.

For SDK browser tests, GitHub Actions uploads the failed tests' traces in the `playwright-failure-traces` artifact. Download and extract the artifact, then open a `trace.zip` with `pnpm exec playwright show-trace path/to/trace.zip`. Local failures from the command above leave their traces under `test-results/`.

## Runtime benchmark

Run `pnpm exec playwright install chromium` once, then run
`pnpm benchmark:runtime`. The **Runtime benchmark** job runs in parallel
with `verify`. It uses the same command on Ubuntu
24.04 with the Node and Playwright versions pinned in the repository.

The benchmark uses the native DOM runtime in headless Chromium:

- Mount and update flat views of 100 and 1,000 nodes, with one shared
  data binding across all labels.
- Mount two forms of 1,000 keyed rows each. Edit one draft through an
  input event, patch one record, reverse the first form's rows, save the
  moved row, and unmount both forms. Each cycle checks focus, draft
  isolation, keyed field reuse, the save payload, and cleanup.
- Mount forms that restore 1,000 or 2,000 top-level or nested draft fields.

Each scenario runs 5 warmup cycles and 30 measured cycles. Each flat
update sample averages 11 calls. Each measured keyed cycle contributes
20 individual draft edits. After measuring retained heap, the benchmark
runs 70 more keyed cycles and records only list reversal times. This
brings list reversal to 100 samples with the same 80 ms p95 limit.

The report lists sample counts, median and p95 synchronous times,
maximum field update callbacks per keyed operation, and the minified
runtime bundle size including core and validation dependencies (gzip level 9).
Browser startup, paint, and the assertions are outside the timed work.

The memory rows report V8 JavaScript heap deltas after forced garbage
collection, using the warmed-up, unmounted page as the baseline. One
snapshot captures the two live forms and another follows the measured
mount and unmount cycles. These deltas describe JavaScript heap on this
workload. Browser process memory and native DOM allocations are outside
this measurement.

### Compare a pull request with main

On pull requests the job checks out the PR head and `main` in separate
directories and installs each revision's locked dependencies. It runs
the candidate first and then `main`, once each on the same runner. Both
use the candidate's benchmark code and a fresh instance of the same
Chromium version. Pushes to `main` measure the pushed commit once.

The job summary shows the candidate's absolute budgets and the difference
between the candidate and `main` for each p95, bundle size, heap measurement
and field update count. A positive difference means the candidate took
longer or used more resources. Exceeding a candidate budget fails the job
even when `main` is slower. A budget overrun on `main` is diagnostic.
A build or functional failure on either revision fails the comparison.

Download the **runtime-benchmark** artifact for `candidate.json` and, on
pull requests, `main.json`. Each file includes the commit, environment,
sampling settings, timings in measurement order (`samplesMs`), medians,
p95s, counts above budget, other metrics and violations. Completed runs
are saved even when a budget fails.

Locally, `pnpm benchmark:runtime` writes `benchmark-results/candidate.json`.
To compare with a checkout of `main` at `../main`, install its dependencies
with `pnpm --dir ../main install --frozen-lockfile` and run
`BENCHMARK_MAIN=../main pnpm benchmark:runtime` from the candidate checkout.

## Community

- [Contributing guide](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)
- Brand assets ([horizontal logo](assets/brand/unfol-logo.svg) · [symbol](assets/brand/unfol-isotipo.svg))

## License

Unfol is distributed under the [MIT License](LICENSE).
