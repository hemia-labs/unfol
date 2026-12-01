import { createUnfol } from "@unfol/runtime";
import {
  createSearchIntegration,
  searchSpec,
  type SearchError,
} from "./search-core";

declare global {
  interface Window {
    searchDemo: { calls: number; release(): void };
  }
}

const errorElement = document.querySelector<HTMLParagraphElement>("#search-error")!;

function clearError(): void {
  errorElement.hidden = true;
  errorElement.textContent = "";
}

function showError(error: SearchError): void {
  errorElement.hidden = false;
  errorElement.textContent = `${error.code}: ${error.message}`;
}

let releasePending: (() => void) | undefined;

function waitForRelease(): Promise<void> {
  if (!new URLSearchParams(window.location.search).has("hold")) {
    return new Promise((resolve) => setTimeout(resolve, 200));
  }
  return new Promise((resolve) => {
    releasePending = resolve;
  });
}

window.searchDemo = {
  calls: 0,
  release() {
    releasePending?.();
    releasePending = undefined;
  },
};

const runtime = createUnfol(
  createSearchIntegration({
    async search(query) {
      window.searchDemo.calls += 1;
      clearError();
      await waitForRelease();
      return query === "A-17" ? [{ orderNumber: "A-17", status: "Preparing" }] : [];
    },
    onError: showError,
  }),
);

try {
  runtime.mount("#order-search", searchSpec, { data: { orders: [] } });
} catch (error) {
  document.querySelector("#order-search")!.textContent =
    error instanceof Error ? error.message : String(error);
}
