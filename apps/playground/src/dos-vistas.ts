import { createUnfol, type View } from "@unfol/runtime";
import {
  createSearchIntegration,
  searchSpec,
  type OrderRow,
  type SearchError,
} from "./search-core";

type Pending = {
  resolve(value: unknown): void;
  reject(reason: unknown): void;
};

type DosVistasApi = {
  readonly calls: number;
  errors: SearchError[];
  resolve(query: string, rows: unknown): Promise<void>;
  reject(query: string, message: string): Promise<void>;
  remountA(): void;
};

declare global {
  interface Window {
    dosVistas: DosVistasApi;
  }
}

const manual = new URLSearchParams(window.location.search).has("manual");
const pendingByQuery = new Map<string, Pending[]>();
const errors: SearchError[] = [];
const errorsElement = document.querySelector<HTMLDivElement>("#dos-vistas-errors")!;
let calls = 0;

const knownRows: Record<string, OrderRow[]> = {
  "A-17": [{ numero: "A-17", estado: "En preparación" }],
  "B-22": [{ numero: "B-22", estado: "En camino" }],
};

function renderErrors(): void {
  errorsElement.hidden = errors.length === 0;
  errorsElement.replaceChildren(
    ...errors.map((error) => {
      const item = document.createElement("p");
      item.textContent = `${error.code}: ${error.message}`;
      return item;
    }),
  );
}

function clearErrors(): void {
  errors.length = 0;
  renderErrors();
}

function showError(error: SearchError): void {
  errors.push(error);
  renderErrors();
}

function search(query: string): Promise<unknown> {
  calls += 1;
  clearErrors();

  if (!manual) {
    return new Promise((resolve) => {
      setTimeout(() => resolve(knownRows[query] ?? []), 200);
    });
  }

  return new Promise((resolve, reject) => {
    const queue = pendingByQuery.get(query) ?? [];
    queue.push({ resolve, reject });
    pendingByQuery.set(query, queue);
  });
}

const runtime = createUnfol(createSearchIntegration({ search, onError: showError }));

let viewA: View | undefined;
let viewB: View | undefined;

function mountA(): void {
  viewA?.unmount();
  viewA = runtime.mount("#view-a", searchSpec, { data: { orders: [] } });
}

function mountB(): void {
  viewB?.unmount();
  viewB = runtime.mount("#view-b", searchSpec, { data: { orders: [] } });
}

mountA();
mountB();

window.dosVistas = {
  get calls() {
    return calls;
  },
  errors,
  async resolve(query, rows) {
    const pending = pendingByQuery.get(query)?.shift();
    if (!pending) throw new Error(`No pending search for "${query}".`);
    pending.resolve(rows);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  },
  async reject(query, message) {
    const pending = pendingByQuery.get(query)?.shift();
    if (!pending) throw new Error(`No pending search for "${query}".`);
    pending.reject(new Error(message));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  },
  remountA: mountA,
};
