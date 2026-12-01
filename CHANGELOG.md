# Changelog

This file records user-facing changes to Unfol. The project is in development and has yet to publish a package release.

## Unreleased

### Added

- Schema 1.1 keyed collections with per-record state, Generator validation, and native DOM and React rendering. Existing 1.0 specs remain supported.

- Versioned JSON specs and structured diagnostics in `@unfol/core`.
- A DOM runtime for registered components, nested views, state and data bindings, and host actions.
- `view.updateData()` patches and `view.unmount()` cleanup for interactive views.
- Playground examples for composition, order searches, isolated views, and status filtering.
- Spec size and depth limits, unit and browser acceptance tests, and a CI workflow.

### Fixed

- Isolated initial state between mounts and guarded container replacement against nested mounts.
- Blocked action dispatch while components recover from a failed render and ignored action errors from disposed views.
- Ignored stale order search results and preserved the prior rows when the host receives an invalid batch.

### Changed

- Resolve binding routes during mount and refresh components that depend on the changed keys.
