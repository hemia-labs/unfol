import React from "react";
import { createRoot } from "react-dom/client";
import { createQueryHost } from "@unfol/core";
import { queryHandlers } from "./queries.mjs";
import { UnfolView } from "@unfol/react";
import { zunoComponents } from "@unfol/zuno";
import { validateSavedView } from "@unfol/generator";
import host from "./host.json";
import { catalog } from "./catalog.mjs";
import source from "./view.json?raw";
import "./styles.css";

const queries = createQueryHost(queryHandlers);
const diagnostic = document.querySelector("#diagnostic");
const components = Object.fromEntries(Object.keys(catalog.components).map(name => [name, zunoComponents[name]]));

function showError(error) {
  const location = error.path ? ` at ${error.path}` : "";
  diagnostic.textContent = `view.json${location}: ${error.message}`;
  diagnostic.hidden = false;
}

const root = createRoot(document.querySelector("#view"), { onUncaughtError: showError });

function render(source) {
  try {
    const result = validateSavedView(JSON.parse(source), { catalog, dataShape: host.dataShape });
    if (!result.ok) throw new Error(result.message);
    diagnostic.hidden = true;
    root.render(<UnfolView spec={result.spec} components={components} catalog={catalog} queries={queries} data={host.data} onInvalidSpec={showError} />);
  } catch (error) {
    showError(error);
  }
}

render(source);
if (import.meta.hot) {
  import.meta.hot.accept("./view.json?raw", updated => { if (updated) render(updated.default); });
}
