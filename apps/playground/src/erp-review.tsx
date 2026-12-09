import { UnfolView, type ReactActionHandler } from "@unfol/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  AlertDialog, AlertDialogClose, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { assigneeName, erpReviewComponents, ReviewViewBoundary } from "./erp-review-components";
import {
  decideErpReview, operatorTwo, requestErp, reviewPath, reviewsPath, toolsPath,
  type Decision, type ErpTool, type Review, type Selection,
} from "./fevex-erp";
import "./erp-review.css";

type Draft = {
  revision: number;
  pending?: Selection[];
  uncertain?: Selection[];
  saving?: Promise<void>;
  saved: boolean;
  deciding: boolean;
};
const savedMessage = "Draft saved";

function message(error: unknown) {
  return error instanceof Error ? error.message : "Could not connect to Fevex.";
}

function sameSelections(saved: readonly Selection[], sent: readonly Selection[]): boolean {
  if (saved.length !== sent.length) return false;
  const byOrder = new Map(sent.map((item) => [item.orderId, item]));
  return saved.every(({ orderId, assigneeId, expectedVersion }) => {
    const item = byOrder.get(orderId);
    return item?.assigneeId === assigneeId && item.expectedVersion === expectedVersion;
  });
}

function ReviewForm({ review, onDecided }: { review: Review; onDecided(result: Review): void }) {
  const draft = useRef<Draft>({ revision: review.revision, saved: true, deciding: false });
  const focusBeforeConfirm = useRef<HTMLElement>(null);
  const [status, setStatus] = useState(savedMessage);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [decisionError, setDecisionError] = useState("");
  const [deciding, setDeciding] = useState(false);
  const [confirmation, setConfirmation] = useState<{ selections: unknown }>();

  const path = reviewPath(review.id);
  async function reconcileDraft(current: Draft, attempted: Selection[]): Promise<boolean> {
    const latest = await requestErp(path);
    const matches = sameSelections(latest.selections, attempted);
    if (latest.status !== "pending" || latest.revision < current.revision
      || (latest.revision !== current.revision && !matches)) {
      setConflict(true);
      throw new Error("The review changed in Fevex. Your edits are still on screen.");
    }
    current.uncertain = undefined;
    if (matches) {
      current.revision = latest.revision;
      if (current.pending && sameSelections(latest.selections, current.pending)) current.pending = undefined;
    }
    return matches;
  }

  async function flushDraft(current: Draft) {
    try {
      if (current.uncertain) await reconcileDraft(current, current.uncertain);
      while (current.pending) {
        const selections = current.pending;
        current.pending = undefined;
        try {
          const result = await requestErp(path, "PATCH", { revision: current.revision, selections });
          current.revision = result.revision;
        } catch (error) {
          // Keep newer edits while checking whether the failed request actually committed.
          current.pending ??= selections;
          current.uncertain = selections;
          if (!await reconcileDraft(current, selections)) throw error;
        }
      }
      current.saved = true;
      setStatus(savedMessage);
    } catch (error) {
      setError(message(error));
      setStatus("");
    }
  }

  function startSaving(current: Draft) {
    current.saved = false;
    setError("");
    setStatus("Saving draft…");
    current.saving ??= flushDraft(current).finally(() => { current.saving = undefined; });
  }

  const actions: Record<string, ReactActionHandler> = {
    "review.saveDraft": ({ selections }) => {
      const current = draft.current;
      if (current.deciding || conflict || !Array.isArray(selections)) return;
      current.pending = selections;
      startSaving(current);
    },
    "review.confirm": ({ selections }) => {
      if (draft.current.deciding) return;
      const focused = document.activeElement;
      focusBeforeConfirm.current = focused instanceof HTMLElement ? focused : null;
      setDecisionError("");
      setConfirmation({ selections });
    },
    "review.dismiss": () => decide({ status: "dismissed" }),
  };

  async function decide(decision: Decision) {
    const current = draft.current;
    if (current.deciding) return;
    current.deciding = true;
    setDeciding(true);
    setDecisionError("");
    try {
      await current.saving;
      if (decision.status === "confirmed" && !current.saved) {
        setDecisionError("Your latest edit has not been saved. Edit the draft or reload it before confirming.");
        return;
      }
      if (decision.status === "dismissed") setError("");
      onDecided(await decideErpReview(review.id, current.revision, decision));
    } catch (error) {
      (decision.status === "confirmed" ? setDecisionError : setError)(message(error));
    } finally {
      current.deciding = false;
      setDeciding(false);
    }
  }

  return (
    <>
      <fieldset className="min-w-0" disabled={deciding || conflict} aria-label="Review assignees" data-renderer="unfol-react-zuno">
        <ReviewViewBoundary>
          <UnfolView spec={review.spec} components={erpReviewComponents} actions={actions}
            initialState={{ selections: review.selections }} data={{ proposals: review.proposals }} />
        </ReviewViewBoundary>
      </fieldset>
      <p role="status" className="mt-4 text-sm text-muted-foreground">{status}</p>
      {error && (
        <div className="grid justify-items-start gap-2">
          <p role="alert" className="text-sm text-destructive">{error}</p>
          {conflict ? (
            <Button variant="outline" onClick={() => location.reload()}>Load draft from Fevex</Button>
          ) : draft.current.pending && (
            <Button variant="outline" disabled={deciding} onClick={() => startSaving(draft.current)}>Retry save</Button>
          )}
        </div>
      )}
      <AlertDialog open={!!confirmation} onOpenChange={(open) => {
        if (!open && !deciding) setConfirmation(undefined);
      }}>
        <AlertDialogContent finalFocus={focusBeforeConfirm}>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm ERP changes</AlertDialogTitle>
            <AlertDialogDescription>The ERP will assign the orders to the people selected in this draft.</AlertDialogDescription>
          </AlertDialogHeader>
          {decisionError && <p role="alert" className="text-sm text-destructive">{decisionError}</p>}
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={deciding} />}>Back to draft</AlertDialogClose>
            <Button type="button" disabled={deciding}
              onClick={() => confirmation && void decide({ status: "confirmed", selections: confirmation.selections })}>
              {deciding ? "Applying…" : "Apply reassignments"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SaveAsTool({ review }: { review: Review }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tool, setTool] = useState<ErpTool>();
  const [error, setError] = useState("");

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name")).trim();
    if (!name || busy) return;
    setBusy(true);
    setError("");
    try {
      setTool(await requestErp<ErpTool>(`${reviewPath(review.id)}/save-as-tool`, "POST", { name, prepare: review.prepare }));
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  if (tool) return <p role="status">Tool saved: {tool.name} · Version {tool.version}</p>;
  if (!editing) return <Button onClick={() => setEditing(true)}>Save as tool</Button>;

  return (
    <form aria-label="Tool definition" onSubmit={publish} className="grid max-w-sm gap-3">
      <p className="text-sm text-muted-foreground">The tool will use the same filter and rule for new orders and ask for confirmation.</p>
      <label htmlFor="tool-name" className="text-sm font-medium">Tool name</label>
      <input id="tool-name" name="name" defaultValue="Reassign pending orders" maxLength={80} required
        className="rounded-md border border-input bg-background px-3 py-2 text-sm" />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Publish tool"}</Button>
    </form>
  );
}

const reviewTitles: Record<Review["status"], string> = {
  pending: "Pending review",
  confirmed: "Review confirmed",
  dismissed: "Review dismissed",
  empty: "No pending orders",
};
const assignmentLabels = { applied: "Reassigned", unchanged: "Unchanged", conflict: "Changed in the ERP" };
const menu = operatorTwo ? "?operator=2" : "/erp-review/";

function ErpReviewPlayground() {
  const [review, setReview] = useState<Review>();
  const [tools, setTools] = useState<ErpTool[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [loseResponse, setLoseResponse] = useState(true);
  const [requestedReview] = useState(() => new URLSearchParams(location.search).get("review"));

  useEffect(() => {
    const controller = new AbortController();
    const load = requestedReview
      ? requestErp(reviewPath(requestedReview), "GET", undefined, controller.signal).then(setReview)
      : requestErp<ErpTool[]>(toolsPath, "GET", undefined, controller.signal).then(setTools);
    void load.catch((error) => {
      if (!controller.signal.aborted) setError(message(error));
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [requestedReview]);

  const runningAgentId = review?.agent && review.runStatus === "running" ? review.id : undefined;
  useEffect(() => {
    if (!runningAgentId) return;
    const path = reviewPath(runningAgentId);
    const controller = new AbortController();
    let timer = window.setTimeout(refresh, 600);

    async function refresh() {
      try {
        const latest = await requestErp(path, "GET", undefined, controller.signal);
        if (controller.signal.aborted) return;
        setReview(latest);
        setError("");
        if (latest.runStatus !== "running") return;
      } catch (error) {
        if (controller.signal.aborted) return;
        setError(`${message(error)} Retrying…`);
      }
      timer = window.setTimeout(refresh, 1000);
    }

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [runningAgentId]);

  async function start(path: string, mode?: "openai") {
    setBusy(true);
    setError("");
    try {
      const result = await requestErp(path, "POST", { loseResponse, mode });
      const url = new URL(location.href);
      url.searchParams.set("review", result.id);
      history.replaceState(null, "", url);
      setReview(result);
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  const awaitingOutcome = review && (review.status === "confirmed" || review.status === "dismissed") && !review.outcome;

  async function recoverDecision(current: Review) {
    if (current.status !== "confirmed" && current.status !== "dismissed") return;
    setBusy(true);
    setError("");
    try {
      setReview(await decideErpReview(current.id, current.revision, current.status === "confirmed"
        ? { status: "confirmed", selections: current.selections }
        : { status: "dismissed" }));
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid max-w-3xl grid-cols-1 gap-6 px-5 py-8 sm:px-8 sm:py-12">
      <nav aria-label="Playground examples" className="flex flex-wrap gap-4 text-sm">
        <a href="/orders/" className="underline underline-offset-4">Orders</a>
        <a href="/agent/" className="underline underline-offset-4">Agent workspace</a>
        <a href={menu} aria-current="page" className="font-semibold">ERP Review with Fevex</a>
      </nav>
      <header className="grid gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Order reassignment</h1>
        <p className="text-sm text-muted-foreground">Fevex runs the review against a simulated ERP.</p>
      </header>
      <nav aria-label="Demo operator" className="flex gap-4 text-sm">
        <a href="/erp-review/" aria-current={operatorTwo ? undefined : "page"} className="underline underline-offset-4 aria-[current=page]:font-semibold">Operator 1</a>
        <a href="?operator=2" aria-current={operatorTwo ? "page" : undefined} className="underline underline-offset-4 aria-[current=page]:font-semibold">Operator 2</a>
      </nav>
      <section aria-label="Order review" className="grid grid-cols-1 gap-5 rounded-xl border border-border bg-card p-5 text-card-foreground sm:p-7">
        {busy && <p role="status">Loading…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!review && !busy && !requestedReview && (
          <>
            <div className="grid justify-items-start gap-3">
              <div className="flex flex-wrap gap-3">
                <Button onClick={() => void start(reviewsPath)}>Review pending orders (simulated)</Button>
                <Button variant="outline" onClick={() => void start(reviewsPath, "openai")}>Review with OpenAI</Button>
              </div>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" checked={loseResponse} onChange={(event) => setLoseResponse(event.currentTarget.checked)} />
                Simulate a lost response after the ERP saves the changes
              </label>
            </div>
            {tools.length > 0 && (
              <nav aria-label="Saved tools" className="grid gap-3 border-t border-border pt-5">
                <h2 className="font-semibold">Saved tools</h2>
                <ul className="grid gap-2">
                  {tools.map((tool) => <li key={tool.id} className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" className="h-auto max-w-full whitespace-normal wrap-anywhere text-left" onClick={() => void start(`${toolsPath}/${encodeURIComponent(tool.id)}/runs`)}>
                      Run {tool.name}
                    </Button>
                    <span className="text-sm text-muted-foreground">Version {tool.version}</span>
                  </li>)}
                </ul>
              </nav>
            )}
          </>
        )}
        {review && (
          <>
            <h2 className="text-lg font-semibold">{awaitingOutcome ? "Decision recorded" : reviewTitles[review.status]}</h2>
            {review.agent && <p className="text-sm text-muted-foreground">OpenAI · {review.agent.model}</p>}
            {runningAgentId && <p role="status">{review.status === "pending"
              ? "Preparing the review with OpenAI…" : "Waiting for the ERP result…"}</p>}
            {awaitingOutcome && !runningAgentId && (
              <div className="grid justify-items-start gap-3">
                <p className="text-sm text-muted-foreground">Fevex is still waiting for the ERP result.</p>
                <Button variant="outline" disabled={busy} onClick={() => void recoverDecision(review)}>Check result</Button>
              </div>
            )}
            {review.tool && <p className="text-sm text-muted-foreground">{review.tool.name} · Version {review.tool.version}</p>}
            {review.status === "pending" && !runningAgentId && (
              review.runStatus === "paused" && review.spec != null
                ? <ReviewForm key={review.id} review={review} onDecided={setReview} />
                : <p role="alert">Fevex could not prepare this review. Return to review options to try again.</p>
            )}
            {review.outcome && (
              <ul aria-label="Reassignment results" className="grid gap-2 text-sm">
                {review.outcome.assignments.map((item) => <li key={item.orderId}>
                  {item.orderId} · {assigneeName(item.assigneeId)} · {assignmentLabels[item.status]}
                </li>)}
              </ul>
            )}
            <p className="text-sm text-muted-foreground">Reassignments recorded in the ERP: <strong>{review.erp.writes.length}</strong></p>
            {review.outcome?.permissionDenied && <p role="alert" className="text-sm text-destructive">Reassignment permission changed during the run.</p>}
            {review.status === "confirmed" && review.runStatus === "completed" && review.outcome && !review.outcome.permissionDenied &&
              <div><SaveAsTool key={review.id} review={review} /></div>}
          </>
        )}
        {(review || requestedReview) && <a href={menu} className="w-fit text-sm underline underline-offset-4">Back to review options</a>}
      </section>
    </main>
  );
}

createRoot(document.querySelector("#erp-review")!).render(<ErpReviewPlayground />);
