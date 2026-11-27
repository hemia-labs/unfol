# Unfol

**Your components. Unfol’s engine.**

Unfol is an open-source TypeScript runtime that turns JSON specifications into interactive views using your application's components and actions.

Write a spec by hand, generate it in an agent workflow, or reopen a saved spec with fresh data. Once mounted, the view handles interaction locally through registered actions.

## Status

The web runtime is an early prototype. It supports nested components, state and data bindings, registered actions, data patches, and independent view lifecycles. Run it from this workspace while the packages and API are being prepared for release. The first-party generator, Fevex integration, and npm publication are planned.

## Quick start

Use the Node.js version in [`.nvmrc`](.nvmrc) and pnpm 10.33.1, as pinned in [`package.json`](package.json).

```bash
git clone https://github.com/hemia-labs/unfol.git
cd unfol
pnpm install --frozen-lockfile
pnpm dev
```

Open the [playground](http://localhost:5183/) and try these examples.

| Route | Example |
| --- | --- |
| `/` | Mount a heading and compose two headings in a `Stack`. |
| `/consulta/` | Enter `A-17` and run the registered order search action. |
| `/dos-vistas/` | Search for `A-17` and `B-22` in independent views. |
| `/pedidos/` | Filter sample orders by status. |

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

## Repository layout

| Path | Responsibility |
| --- | --- |
| [`packages/core`](packages/core) | TypeScript types, the versioned JSON schema, and validation. |
| [`packages/runtime`](packages/runtime) | DOM mounting, bindings, action dispatch, data patches, and cleanup. |
| [`apps/playground`](apps/playground) | Vite host and runnable examples. |
| [`e2e`](e2e) | Playwright acceptance tests in Chromium. |

## Runtime behavior

Each mount copies its initial state with `structuredClone`. Supply cloneable values in `state`, including when overriding it in the mount options. The runtime resolves binding routes during mount and refreshes the components that use the changed keys.

If a component throws while rendering a data patch, `updateData()` propagates the error and the runtime pauses action dispatch for that view. A successful `updateData()` call retries the pending renders and resumes dispatch. Another mount cannot replace a view in the same container while a mount is already in progress.

UI specs allow up to 64 levels of nesting from the document root, 50,000 JSON values, and 1,000,000 UTF-16 code units across property names and strings. Specs that exceed these limits return `INVALID_SPEC`.

## Development

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Run the browser installation command when setting up Playwright for the first time. `pnpm build` produces ESM and TypeScript declarations for the packages and a production build of the playground. The workspace currently imports the TypeScript source directly.

## Community

- [Contributing guide](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)

## License

Unfol is distributed under the [MIT License](LICENSE).
