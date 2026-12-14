# Contributing to Unfol

Contributions to the runtime, playground, tests, and documentation are welcome. Follow the [Code of Conduct](CODE_OF_CONDUCT.md) in project spaces.

Use English for playground copy, documentation, code comments, and test descriptions. Integration tests should match the labels supplied by the application under test.

## Report an issue

Search [existing issues](https://github.com/hemia-labs/unfol/issues) before opening one. For a bug, include the commit or version, your browser and Node.js versions if relevant, the expected and actual behavior, and a small reproducible example. Use synthetic specs and data where possible. Send suspected vulnerabilities through the [security reporting channel](SECURITY.md).

## Submit a change

1. Follow the [quick start](README.md#quick-start) to install the workspace. Fork the repository and make your changes on a [Gitflow branch](#branch-names).
2. Keep changes focused. Put schema and validation changes in `packages/core`, browser execution in `packages/runtime`, and host-specific components and actions in `apps/playground`.
3. Identify the observable behavior and [choose the test](#choosing-a-test) that would catch it breaking.
4. Run the [development checks](README.md#development). Include the relevant test results and any compatibility impact in the pull request.
5. Record user-facing changes under **Unreleased** in the [changelog](CHANGELOG.md). For SDK changes, run `pnpm changeset` and commit the generated Markdown file. Select every package you changed directly. CI checks coverage except for tests. See the [release guide](PACKAGES.md#automated-releases).

## Branch names

Use a Gitflow prefix followed by a descriptive name. Include the task ID when available, for example `feature/sdk-29-ai-providers`.

| Prefix | Purpose |
| --- | --- |
| `feature/` | New functionality, tooling or documentation |
| `bugfix/` | Corrections during development |
| `release/` | Preparation for a release |
| `hotfix/` | Urgent fixes to a shipped version |
| `support/` | Maintenance of an older release line |

Run `pnpm check:branch` on your branch before pushing. CI checks the source branch of each pull request. The long-lived names `main` and `develop` are exempt. The version PR from `hemia-ci[bot]` in this repository uses the reserved Changesets branch `changeset-release/main`. Unfol targets `main` for integration.

## Choosing a test

Ask what could break for a user or a host application, then look for a test that would catch that failure.

| Decision | When to use it | Unfol example |
| --- | --- | --- |
| Reuse | An existing test exercises the affected path and already asserts the expected result. Run it and cite it in the PR. | After refactoring row reconciliation, run the [keyed collection test](e2e/collections.spec.ts) that checks each draft stays with its record after reordering. |
| Extend | The same setup and rule cover the change, but an input or an assertion is missing. Add a table row or a focused assertion. | Add a newly reported invalid input to the schema validation cases when it should produce the same diagnostic. |
| Add | A distinct failure could still reach users while the existing tests pass. Choose the lowest layer that can reproduce it reliably. | If closing an editor loses keyboard focus, cover the interaction in Playwright and assert which control receives focus. |

Use Vitest for schema and runtime logic. Use Playwright when the outcome depends on the browser, such as focus or teardown. For bugs, show the check failing on the affected revision and passing with the fix when reproducible. A temporary probe can help isolate the cause. Keep it as a regression test only if it covers a lasting gap.

For documentation-only changes, check the instructions, commands, and links that changed. Report those checks in the PR.

## Versioning

The API is experimental while the prototype is under development. Published releases will follow [Semantic Versioning](https://semver.org/). The `schemaVersion` field versions the JSON document format independently of package releases. Changes that affect persisted specs should document the compatibility impact and any migration steps.
