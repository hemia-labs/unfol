# Installing and releasing the Unfol SDK

Check the [release history](https://github.com/hemia-labs/unfol/releases) and `npm view @unfol/core dist-tags` for availability. You can always test a local build. All five packages use the same version, independently of the JSON schema version. They provide ESM and TypeScript declarations. Use an ESM project with TypeScript module resolution set to `NodeNext` or `Bundler`.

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

For each project the check verifies the dependency tree, compiled imports and declarations, typechecks the consumers and runs the ESM example in Node. Chromium opens a small app at desktop and mobile widths to verify tooltip hover, popover placement and keyboard focus after dismissal. The command copies the archives to the destination only after both projects pass. Omit the path to discard them. Main builds retain the tested archives as the `npm-release` artifact for 14 days.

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

## Automated releases

Run `pnpm changeset` for SDK changes and select each directly changed package. Commit the new note under `.changeset/`. The fixed group versions all five packages together. Keep the internal references at `workspace:*`. Changesets manages alpha counters and package changelogs. Files under `.changeset/pre/` have already been consumed.

1. After a source PR reaches `main`, [Package releases](.github/workflows/publish-packages.yml) runs CI. The Hemia app creates or updates the draft `chore: release packages (alpha)` on `changeset-release/main`. Review the versions, notes, test results and exact internal dependencies.
2. Merging that PR consumes the changesets. Only a complete version and changelog batch with no unrelated edits can publish. A manual run on `main` only rehearses. Merging while disabled consumes the notes without publishing. Enabling later requires a new version PR.
3. With publication enabled, the `npm` job uses GitHub OIDC and the exact tested archives. It checks all five registry entries before writing. It publishes Core, Generator, Runtime, React and ZUNO in order with public access and tag `next`. The workflow accepts alpha versions only. Review the tag policy before leaving prerelease mode.
4. After npm confirms each SHA-512 integrity and tag, a separate job runs `pnpm test:packages --registry` against those exact versions on React 18 and 19. GitHub then records one prerelease for the SDK under `v<version>`.

For a local rehearsal, build and test as above and run `node scripts/release.mjs dry-run ../unfol-sdk`. For a partial publication, inspect the registry and rerun failed jobs from the original workflow while the artifact is available. Matching versions are skipped. A different integrity, unexpected tag or newer release stops publication. Use a new version for changed content.

### First publication and activation

Keep the repository variable `ENABLE_NPM_PUBLISH=false` until the npm setup is complete. Install `hemia-ci` on Unfol with contents and pull requests write access. Grant the repository access to the organization variable `RELEASE_APP_CLIENT_ID` and secret `RELEASE_APP_PRIVATE_KEY`. Restrict the GitHub environment `npm` to the branch `main`.

Before merging the first version PR, sign in with 2FA and confirm write access to the `@unfol` scope. Check each name and existing version. For missing packages, use the reviewed `0.1.0-alpha.0` archives from the main workflow, outside the workspace. Publish each missing archive with `npm publish <archive.tgz> --ignore-scripts --registry=https://registry.npmjs.org/ --access public --tag next` in the order above. Verify version, tag and integrity against the rehearsal before proceeding. Run the registry checks from the same commit.

Configure [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) on every package. Allow direct publication only. With npm 11.15.0, review each connection and complete the requested 2FA challenges.

```sh
for package in core generator runtime react zuno; do
  npm trust github "@unfol/$package" --repo=hemia-labs/unfol \
    --file=publish-packages.yml --env=npm --allow-publish || break
  npm trust list "@unfol/$package" || break
done
```

Set `ENABLE_NPM_PUBLISH=true` only after verifying all five connections. Merge the reviewed version PR in time for the first successful OIDC publication within npm's two-day activation window. No npm token is needed in GitHub.
