import { englishFevexText } from "./fevex-english";

export type Selection = { orderId: string; assigneeId: string; expectedVersion: number };
export type Proposal = {
  orderId: string;
  expectedVersion: number;
  proposedAssigneeId: string;
  eligibleAssigneeIds: string[];
};

type Preparation = {
  scope: "pending" | "overdueToday";
  rule: "preferCurrentEligible" | "leastLoadedEligible";
};

export type ErpTool = { id: string; name: string; version: number };
export type Review = {
  id: string;
  spec: unknown;
  status: "pending" | "confirmed" | "dismissed" | "empty";
  runStatus: string;
  revision: number;
  proposals: Proposal[];
  selections: Selection[];
  prepare: Preparation;
  agent?: { provider: "openai"; model: string };
  tool?: ErpTool;
  outcome?: {
    permissionDenied?: boolean;
    assignments: (Selection & { status: "applied" | "unchanged" | "conflict" })[];
  };
  erp: { writes: unknown[] };
};

const api = (import.meta.env.VITE_FEVEX_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "");
export const reviewsPath = "/unfol/erp-reviews";
export const toolsPath = "/unfol/erp-tools";
export const reviewPath = (id: string) => `${reviewsPath}/${encodeURIComponent(id)}`;
export const operatorTwo = new URLSearchParams(location.search).get("operator") === "2";

// This token is a public identity provided by the Fevex ERP demo.
export async function requestErp<T = Review>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers = new Headers();
  if (operatorTwo) headers.set("authorization", "Bearer demo-operator-token");
  if (body !== undefined) headers.set("content-type", "application/json");
  const response = await fetch(api + path, { method, headers, signal, body: JSON.stringify(body), cache: "no-store" });
  if (!response.ok) {
    const data = await response.json().catch(() => undefined);
    throw new Error(typeof data?.message === "string"
      ? englishFevexText(data.message)
      : `Fevex could not complete the request (HTTP ${response.status}).`);
  }
  return response.json();
}

export type Decision = { status: "confirmed"; selections: unknown } | { status: "dismissed" };

export function decideErpReview(id: string, revision: number, decision: Decision) {
  return requestErp(`${reviewPath(id)}/decision`, "POST", { revision, ...decision });
}
