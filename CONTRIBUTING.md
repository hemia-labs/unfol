# Contributing to Unfol

Contributions to the runtime, playground, tests, and documentation are welcome. Follow the [Code of Conduct](CODE_OF_CONDUCT.md) in project spaces.

Use English for playground copy, documentation, code comments, and test descriptions. Integration tests should match the labels supplied by the application under test.

## Report an issue

Search [existing issues](https://github.com/hemia-labs/unfol/issues) before opening one. For a bug, include the commit or version, your browser and Node.js versions if relevant, the expected and actual behavior, and a small reproducible example. Use synthetic specs and data where possible. Send suspected vulnerabilities through the [security reporting channel](SECURITY.md).

## Submit a change

1. Follow the [quick start](README.md#quick-start) to install the workspace. Fork the repository and make your changes on a branch.
2. Keep changes focused. Put schema and validation changes in `packages/core`, browser execution in `packages/runtime`, and host-specific components and actions in `apps/playground`.
3. Add a regression test when changing observable behavior. Use Vitest for schema and runtime logic and Playwright for browser behavior such as focus, event dispatch, and teardown.
4. Run the [development checks](README.md#development). Include the relevant test results and any compatibility impact in the pull request.
5. Record user-facing changes under **Unreleased** in the [changelog](CHANGELOG.md).

## Versioning

The API is experimental while the prototype is under development. Published releases will follow [Semantic Versioning](https://semver.org/). The `schemaVersion` field versions the JSON document format independently of package releases. Changes that affect persisted specs should document the compatibility impact and any migration steps.
