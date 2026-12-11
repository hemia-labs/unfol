# Your Unfol app

Run `pnpm dev` and open the printed URL. Edit `view.json` in your editor. The preview checks the document against `catalog.mjs` on every save and shows the path for contract errors. The initial scratchpad demonstrates a bound field and a button that changes local state.

## Generate a new view

Install a current Codex CLI with `npm install -g @openai/codex` and authenticate with `codex login`. In this directory, run:

```sh
pnpm generate "Create a reading journal with a title field, a notes area and a button that clears the notes."
```

The Node command sends your prompt and the component contract to Codex. On success it replaces `view.json` with the validated result. Save a copy or commit the current file first if you want to keep both designs. A rejected generation leaves the existing file intact. The manual preview, build and subsequent reopening of the JSON work without Codex or credentials.

## Try selection and combined conditions

In a fresh starter, copy the example files into the app. These commands replace the current view and its host data.

```sh
cp examples/selection/view.json examples/selection/host.json .
pnpm dev
```

Open Ada's row. The view copies her record and ID, clears the note and opens her detail dialog in one `state.patch`. Enter a note to enable **Listo**. Open Lin's row next. Her ID and name appear with an empty note, and **Listo** is already enabled. The same dialog evaluates a nested `any` / `all` condition for both rows.

You can edit the example by hand or run `pnpm generate` with your own request. The agent receives the `dataShape` from `host.json`. The browser supplies its `data` values to the view.

## Try reactive queries

In a fresh app, install the library example and start the preview.

```sh
cp examples/queries/* .
pnpm dev
```

Open the view to load the library. Enter `atlas` to see two titles, or `xyz` to see the empty state. To see the error state, switch the browser network to offline and change the filter. Restore the network and change the filter to load results again.

The query in `view.json` reads `state.term`. Its registered handler in `queries.mjs` fetches the local fixture. The result is available at `data.books` and its phase at `data.booksStatus`. The three status messages, their conditions and the repeated titles are all declared in the view. Reloading the page runs a fresh query. To have the agent create another view using that same read, run `pnpm generate "Create a searchable library with loading, empty and error messages using searchBooks."`

## Customize the catalog

Choose components in `catalog.mjs` from `@unfol/zuno/catalog`. The preview registers the matching ZUNO implementations by name. Both authoring paths use this catalog. To add a host action, declare its arguments under `catalog.actions` and pass its handler through the `actions` prop of `UnfolView` in `main.jsx`. To use a different model provider, replace the `complete` callback in `generate.mjs`.

Run `pnpm build` to create the static site in `dist/`. The local Unfol packages in `vendor/` travel with this project. Commit them and `pnpm-lock.yaml` to install it again on another machine.
