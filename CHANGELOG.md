# Changelog

This file records user-facing changes to Unfol. The project is in development and has yet to publish a package release.

## Unreleased

### Added

- Schema 1.2 adds nested bindings, conditional boolean props and opt-in action status with idempotency keys.
- Action registrations can declare `cancellable` and `retryable` policy. Cancellable handlers receive an abort signal tied to view or keyed-row disposal, and non-retryable handlers start a fresh submission after an uncertain failure.
- DOM and React support incremental revisions with stable sibling IDs. Catalog authors can version saved tools and declare field constraints.
- The Chromium benchmark covers a single-row edit and data patch across two independent 1,000-input views.

- The ERP playground can start a review with Fevex's OpenAI agent and resume it after a reload.

- Schema 1.1 keyed collections with per-record state, Generator validation, and native DOM and React rendering. Existing 1.0 specs remain supported.

- Versioned JSON specs and structured diagnostics in `@unfol/core`.
- A DOM runtime for registered components, nested views, state and data bindings, and host actions.
- `view.updateData()` patches and `view.unmount()` cleanup for interactive views.
- Playground examples for composition, order searches, isolated views, and status filtering.
- Spec size and depth limits, unit and browser acceptance tests, and a CI workflow.

### Fixed

- Kept cancellable work alive while React Suspense or Activity hides a view, and canceled it only after the tree is detached, including when a hidden view is unmounted.
- Observed removal inside documents and Shadow DOM only for views with cancellable work, while ignoring temporary container moves.
- Added the React removal marker after hydration only for actions that actually mount; read-only views and collapsed children keep their DOM even when a shared action registry is passed, action views install the marker before the first interaction, a revision that removes the actions or rows drops it again, and queued host errors keep the mount check until they dispatch.
- Reported host errors while Activity hides a view and suppressed only callbacks from removed views.
- Preserved the action registration object as the receiver of its `run` method.
- Kept confirmed event associations when a non-retryable action starts a fresh submission, so moving a button to another status field cannot repeat the write.
- Avoided restoring an event association retired from the budget while a non-retryable replacement was in flight.
- Merged associations split by a revision while a non-retryable replacement was pending, without taking over fields already separated before it began.
- Kept a pending save alive when a hidden Activity container is moved without unmounting React, including ShadowRoot hosts, and ignored internal mutations while the host was detached.
- Detected real React unmounts through the component lifecycle and the logical host boundary, including removing every visible root that belongs to the view, so parent containers, portals, portal destinations inside another root, hidden portals and ShadowRoot roots cancel pending signals. Deferred errors from non-cancellable actions are suppressed after the view is removed.
- Observed only each view's host boundary while cancellable work is pending, avoiding callbacks for unrelated document mutations. Portals share destination observers, keep every view for a shared top node, ignore unrelated removals, reinstall their watch when React replaces the visible root (including text or empty renders, which never look like removals), subscribe only once per node and view, and resolve the committed fiber tree so root swaps are watched regardless of prior commits. Root collection includes fragment siblings and nested portal content and their destinations and ancestors (including through ShadowRoot hosts and hosting iframe elements, whose navigation or removal cancels), so removing only one root of several — or the marker's own container while a portal root stays mounted — keeps the save alive while removing the last destination cancels it, without traversing the whole collection on ordinary edits. Concurrent saves reuse one observer registration set while the watched roots stay the same, each shared parent/child link is subscribed only once per view, and replaced roots are re-watched under their new identity, including after temporary empty renders. Confirmed empty renders stay recognized across later checks and deferred host errors, reactivation after Suspense or Activity clears unmount state, and a hosting iframe's document exit is caught on pagehide as well as load, including opaque-origin replacements — but only cancels when no root outside that document remains, restored roots are re-watched even in the marker's own boundary destination, and deferred errors stay suppressed after the hosting document disappears even for non-cancellable actions. The logical root document's exit cancels even when a portal root remains outside, exterior-root decisions use the current fiber roots, hosting documents are remembered again at every action start, and observer insertion batches are measured by subscription visits. Adopting current roots re-watches them under their new identities, the document that received `createRoot` is observed even when the whole view is projected into an exterior portal, and discarded documents are recognized at deferred error dispatch even when a destination moved documents mid-action. Moving the root container's parent link is watched so a mid-save move into an iframe or auxiliary window re-subscribes to its new hosting document, and documents born without a browsing context (inert fragments) are not mistaken for discarded ones.

- Installed React cancellation before the first action so an immediate unmount aborts its signal.
- Scoped deferred host errors to active row lifetimes, preserving them across state-schema revisions and dropped rows.
- Caught exceptions thrown by the host onError callback.
- Counted pending cancellable actions in constant time and stopped React removal observers once none remain.
- Reset a state draft when a revision changes its record ID, so a save cannot pair a new record with the previous draft.
- Rolled back a DOM edit whose render failed before a later save could publish it.
- Preserved pending and completed action results for reused React rows, including nested rows and action argument alias identity.
- Stopped reusing React rows with binary values or sparse-array changes so actions receive the current snapshot.
- Kept a confirmed action status authoritative when its first render failed, so a later data refresh can surface it.
- Bounded retired action receipts in both active and displaced histories, kept a receipt while any of its events remains visible, and re-trimmed after retired pending actions settled.
- Bounded retired event identities across the scope by retirement time, applying the budget only to retired events so active displaced entries cannot evict them.
- Preserved the retirement date of pending events until their result enters the normal history.
- Dropped receipts that lost every event association, including their displaced indexes, so a new button saves again.
- Kept old attempts that retired most recently even when newer submissions existed, so restoring their events reuses the key.
- Reused unchanged React keyed rows without re-rendering the whole list.
- Isolated initial state between mounts and guarded container replacement against nested mounts.
- Blocked action dispatch while components recover from a failed render and ignored action errors from disposed views.
- Ignored stale order search results and preserved the prior rows when the host receives an invalid batch.

### Changed

- The playground uses English labels, sample orders, and URLs. Existing playground links redirect with their query parameters and fragments intact.
- The playground opens Orders by default and links to ERP Review with Fevex. Playwright opens the technical examples directly.

- Resolve binding routes during mount and refresh components that depend on the changed keys.
