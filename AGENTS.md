# Working on Unfol

Start with the observable outcome. For a bug, describe what a host application or user sees and what should happen instead. Check the relevant issues and open pull requests for an existing reproduction or fix.

## Making a change

- Use [Gitflow branch prefixes](CONTRIBUTING.md#branch-names) for every task, including agent-created branches. This replaces the default `codex/` prefix. Choose `feature/`, `bugfix/`, `release/`, `hotfix/` or `support/` according to the scope. Run `pnpm check:branch` before publishing.
- Follow the [package boundaries](README.md#repository-layout). Keep host-specific components and actions in the host. When changing the schema or catalog contract, check how the Generator and both DOM and React renderers consume it.
- For changes to saved views, check what happens when a host opens a spec created by an earlier version. Document any migration in the PR.
- In a checkout with a `.codegraph/` index, use CodeGraph to locate the symbols and callers involved. Otherwise use the repository search tools.

## Verifying a change

- Find the closest existing test and apply the [test selection guide](CONTRIBUTING.md#choosing-a-test). During development, run the smallest check that can expose the failure.
- Choose the relevant [development checks](README.md#development) from [package.json](package.json). For Fevex integration changes, record the Fevex revision used for acceptance. For runtime performance changes, run `pnpm benchmark:runtime`.
- Report the commands and results for the PR commit. Call out any relevant case that was skipped or still needs verification. Record integration into `main` separately from verification on a branch.
