# Installing and releasing the Unfol SDK

The first candidate is `0.1.0-alpha.0`. It is available from local builds. The registry release is pending. All five packages use the same version, independently of the JSON schema version. They provide ESM and TypeScript declarations. Use an ESM project with TypeScript module resolution set to `NodeNext` or `Bundler`.

## Build a set of tarballs

From a clean checkout with Node 24, npm, pnpm 10.33.1 and tar installed, choose a new output directory.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm exec playwright install chromium
pnpm test:packages ../unfol-sdk
```

Use `pnpm pack` through this check. Running `npm pack` directly in a workspace package leaves source exports pointing at files outside the archive and can retain `workspace:*` dependencies. pnpm rewrites both for distribution.

The check installs the same five archives in two temporary npm projects without overrides. One uses React 18.2.0 and the other uses the starter's React 19 version. Each uses matching React DOM and type packages. npm downloads third-party dependencies as needed.

For each project the check verifies the dependency tree, compiled imports and declarations, typechecks the consumers and runs the ESM example in Node. Chromium opens a small app at desktop and mobile widths to verify tooltip hover, popover placement and keyboard focus after dismissal. The command copies the archives to the destination only after both projects pass. Omit the path to discard them, as CI does.

## Install in a separate application

Copy the tarballs to a `vendor` directory in your app. Keep those files with the app while its lockfile references them. Install all local dependencies in the same command so npm can satisfy internal version pins before a registry release.

| Package | Unfol dependencies | Extra entry points |
| --- | --- | --- |
| `@unfol/core` | None | |
| `@unfol/generator` | Core | |
| `@unfol/runtime` | Core | `/layout`, `/starter`, `/view-model` |
| `@unfol/react` | Runtime | `/layout` |
| `@unfol/zuno` | Core (dependency), React adapter (peer) | `/catalog`, `/theme.css`, `/styles.css` |

For a DOM app with the Generator, run the following from the app directory.

```sh
npm install ./vendor/unfol-core-*.tgz ./vendor/unfol-generator-*.tgz ./vendor/unfol-runtime-*.tgz
```

For the complete SDK, including ZUNO, install all five archives with matching React and React DOM versions. The React adapter requires React. ZUNO also requires React DOM. Both support `^18.2.0 || ^19.0.0`. For a new React 19 app, use these commands.

```sh
npm install ./vendor/unfol-*.tgz react@19 react-dom@19
npm install -D typescript@5 @types/react@19 @types/react-dom@19
```

See [ZUNO styles](packages/zuno/README.md#styles) for the Tailwind CSS v4 imports. To check the SDK in either setup, save this file as `check.mjs` and run `node check.mjs`.

```js
import { createStarterCatalog, validateSavedView } from "@unfol/generator";

const spec = { schemaVersion: "1.2", root: { type: "Metric", props: { label: "Orders", value: 3 } } };
const result = validateSavedView(spec, { catalog: createStarterCatalog(), dataShape: {} });
if (!result.ok) throw new Error(result.message);
console.log(result.spec.root.type); // Metric
```

## Maintainer checklist for a future release

1. Confirm write access to the `@unfol` scope and availability of all five package names and versions on the intended npm registry. Confirm the release version, distribution tag and changelog. Keep the workspace root, playground and starter private.
2. Update the five versions together. Keep internal references as `workspace:*` in source. Use `next` for this prerelease. Review the tag before any stable release.
3. Run the [development checks](README.md#development) and build the tarballs above from the reviewed commit. Inspect the packed manifests, licenses, README files and contents. Preserve this exact set and record the commit and checksums.
4. Only after release approval, publish each verified archive from outside the workspace with `npm publish <archive.tgz> --registry=https://registry.npmjs.org/ --access public --tag next`. Start with Core, then Generator, Runtime, React and ZUNO. Wait for each version to resolve before continuing. Publishing from a source directory would bypass the tested pnpm packaging step.
5. Verify registry versions, integrity and tags. Repeat the clean consumer check using the exact registry versions in place of the tarballs. Record the release separately from the merge. If a version was already published, compare its integrity before resuming. Use a new version for corrections.
