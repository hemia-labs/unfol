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

The web runtime is an early prototype. It supports nested components, state and data bindings, registered actions, data patches, and independent view lifecycles. The first-party Generator validates model proposals against a host catalog. The Fevex playground can save those specs as artifacts and reopen interactive dashboards from chat history. The packages are currently distributed through workspace builds and local tarballs.

## Quick start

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

## Generate a view

`createGenerator(complete)` in `@unfol/generator` accepts a model adapter that returns a JSON object or string. Call the returned `generate` function with `prompt`, `schemaVersion: "1.0"`, `catalog`, and `dataShape`. The result contains either a validated `spec` or a diagnostic with `MISSING_CAPABILITY`, `INVALID_SPEC`, or `MODEL_ERROR`. The catalog describes the host's registered components and actions. Current data stays with the host and is supplied when mounting the view or applying a patch.

Set `required: true` on a prop contract in the Generator catalog and the host component registry when a component needs that prop to render. A literal in `props` or a valid entry in `bind` satisfies the requirement. The Generator also checks supplied table columns against literal rows, state rows, or the declared shape of host data.

## Render a view with React

The optional `@unfol/react` workspace package renders Unfol specs in the
application’s React tree. The host registers its components and actions.
Use `defineReactComponent` to declare each component’s props and events
and return host elements from its `render` callback. Use `writeBinding` to
write an editable prop to view state and `emit` to dispatch a spec event.

Pass the spec, components, and actions to `<UnfolView />`. Supply current
host data through its `data` prop. Update it with a new object containing
all data fields used by the spec. Keep the spec object stable for the
lifetime of a view. A new spec object starts a new view. Components keep
their React identity during data updates, including the sample input’s focus.

See the [React search example](apps/playground/src/react-demo.tsx) and
its [browser tests](e2e/react-adapter.spec.ts).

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

## Run the Fevex sales dashboard

Use a sibling checkout of `fevex` containing the dashboard integration. Install its Bun workspace dependencies and build its packages following the Fevex setup. Prepare Unfol from this checkout.

```bash
pnpm prepare:fevex ../fevex/examples/nest-api/.fevex/unfol
```

Set `FEVEX_UNFOL_DIR` to the absolute path of that directory when starting `bun run dev:nest` in Fevex with a configured model provider. Run `bun run dev:next` and open the [sales dashboard chat](http://localhost:3000/?agent=sales-dashboard). The demo uses sample monthly sales and stores artifact bytes, message history, and the last loaded month on disk.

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

To run the Chromium acceptance suite against the two checkouts, run `pnpm test:e2e:fevex` from Unfol after installing Chromium. Set `FEVEX_REPO` if the Fevex checkout is elsewhere. The suite starts the Fevex demos and the Unfol playground with temporary data and deterministic model gateways. It covers the dashboard and the two-operator ERP flow, including recovery after a failed confirmation and zero model calls when the saved tool is used. GitHub Actions runs the same suite against a pinned Fevex commit without API keys.

## Repository layout

| Path | Responsibility |
| --- | --- |
| [`packages/core`](packages/core) | TypeScript types, the versioned JSON schema, and validation. |
| [`packages/runtime`](packages/runtime) | DOM mounting, bindings, action dispatch, data patches, and cleanup. |
| [`packages/generator`](packages/generator) | Provider-neutral generation and validation against host capabilities. |
| [`packages/react`](packages/react) | Optional React renderer, component registration, and view state. |
| [`apps/playground`](apps/playground) | Vite host and runnable examples. |
| [`e2e`](e2e) | Playwright acceptance tests in Chromium. |
| [`e2e-fevex`](e2e-fevex) | Playwright acceptance tests for the Fevex chat integration. |

## Runtime behavior

Each mount copies its initial state with `structuredClone`. Supply cloneable values in `state`, including when overriding it in the mount options. The runtime resolves binding routes during mount and refreshes the components that use the changed keys.

If a component throws while rendering a data patch, `updateData()` propagates the error and the runtime pauses action dispatch for that view. A successful `updateData()` call retries the pending renders and resumes dispatch. Another mount cannot replace a view in the same container while a mount is already in progress.

Keep component update callbacks focused on rendering. Calls to `updateData()` or `writeBinding()` for that view while a component is updating throw before applying the nested write.

UI specs accept JSON literals with finite numbers and plain objects. They allow up to 64 levels of nesting from the document root, 50,000 JSON values, and 1,000,000 UTF-16 code units across property names and strings. Invalid literals and specs that exceed these limits return `INVALID_SPEC`.

## Development

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Playwright opens the composition, order search, independent views, React, and keyed collection fixtures directly. Their tests live in [`e2e/`](e2e/).

Run the browser installation command when setting up Playwright for the first time. `pnpm build` produces ESM and TypeScript declarations for the packages and a production build of the playground. Workspace imports resolve to TypeScript source. After a build, `pnpm pack` in a package directory exports the compiled ESM and its declarations.

## Runtime benchmark

Run `pnpm exec playwright install chromium` once, then run
`pnpm benchmark:runtime`. The benchmark reports the byte size of the
self-contained, minified browser bundle using gzip level 9. The bundle
includes the runtime, core, and validation dependencies.

Headless Chromium mounts 100 and 1,000 nodes, counting one stack and its
text children. Each update changes a shared data binding on every text
child. The report includes the median and the 95th percentile for
synchronous mount and update times. It excludes browser startup, paint,
and the DOM checks that verify the result. GitHub Actions includes these
measurements in the job summary. CI checks rendering and cleanup while
reporting timings without fixed cutoffs for shared runners.

## Community

- [Contributing guide](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)
- Brand assets ([horizontal logo](assets/brand/unfol-logo.svg) · [symbol](assets/brand/unfol-isotipo.svg))

## License

Unfol is distributed under the [MIT License](LICENSE).
