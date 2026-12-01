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
const savedMessage = "Borrador guardado";

function message(error: unknown) {
  return error instanceof Error ? error.message : "No se pudo conectar con Fevex.";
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
      throw new Error("La revisión cambió en Fevex. Tus cambios siguen en pantalla.");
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
    setStatus("Guardando borrador…");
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
        setDecisionError("El último cambio sigue pendiente de guardar. Edita el borrador o recarga antes de confirmar.");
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
      <fieldset className="min-w-0" disabled={deciding || conflict} aria-label="Revisar responsables" data-renderer="unfol-react-zuno">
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
            <Button variant="outline" onClick={() => location.reload()}>Cargar borrador de Fevex</Button>
          ) : draft.current.pending && (
            <Button variant="outline" disabled={deciding} onClick={() => startSaving(draft.current)}>Reintentar guardado</Button>
          )}
        </div>
      )}
      <AlertDialog open={!!confirmation} onOpenChange={(open) => {
        if (!open && !deciding) setConfirmation(undefined);
      }}>
        <AlertDialogContent finalFocus={focusBeforeConfirm}>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar cambios en el ERP</AlertDialogTitle>
            <AlertDialogDescription>Se aplicarán los responsables elegidos en el borrador.</AlertDialogDescription>
          </AlertDialogHeader>
          {decisionError && <p role="alert" className="text-sm text-destructive">{decisionError}</p>}
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={deciding} />}>Volver al borrador</AlertDialogClose>
            <Button type="button" disabled={deciding}
              onClick={() => confirmation && void decide({ status: "confirmed", selections: confirmation.selections })}>
              {deciding ? "Aplicando…" : "Aplicar reasignaciones"}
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

  if (tool) return <p role="status">Herramienta guardada: {tool.name} · Versión {tool.version}</p>;
  if (!editing) return <Button onClick={() => setEditing(true)}>Guardar como herramienta</Button>;

  return (
    <form aria-label="Definición de la herramienta" onSubmit={publish} className="grid max-w-sm gap-3">
      <p className="text-sm text-muted-foreground">La herramienta aplicará el mismo filtro y regla a pedidos nuevos y pedirá confirmación.</p>
      <label htmlFor="tool-name" className="text-sm font-medium">Nombre de la herramienta</label>
      <input id="tool-name" name="name" defaultValue="Reasignar pedidos pendientes" maxLength={80} required
        className="rounded-md border border-input bg-background px-3 py-2 text-sm" />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Publicar herramienta"}</Button>
    </form>
  );
}

const reviewTitles: Record<Review["status"], string> = {
  pending: "Revisión pendiente",
  confirmed: "Revisión confirmada",
  dismissed: "Revisión descartada",
  empty: "Sin pedidos pendientes",
};
const assignmentLabels = { applied: "Reasignado", unchanged: "Sin cambios", conflict: "Cambió en el ERP" };
const menu = operatorTwo ? "?operator=2" : "/revision-erp/";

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

  async function start(path: string) {
    setBusy(true);
    setError("");
    try {
      const result = await requestErp(path, "POST", { loseResponse });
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
      <a href="/" className="w-fit text-sm underline underline-offset-4">Volver al playground</a>
      <header className="grid gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Reasignación de pedidos</h1>
        <p className="text-sm text-muted-foreground">Fevex ejecuta la revisión contra un ERP simulado.</p>
      </header>
      <nav aria-label="Operador de la demo" className="flex gap-4 text-sm">
        <a href="/revision-erp/" aria-current={operatorTwo ? undefined : "page"} className="underline underline-offset-4 aria-[current=page]:font-semibold">Operador 1</a>
        <a href="?operator=2" aria-current={operatorTwo ? "page" : undefined} className="underline underline-offset-4 aria-[current=page]:font-semibold">Operador 2</a>
      </nav>
      <section aria-label="Revisión de pedidos" className="grid grid-cols-1 gap-5 rounded-xl border border-border bg-card p-5 text-card-foreground sm:p-7">
        {busy && <p role="status">Cargando…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!review && !busy && !requestedReview && (
          <>
            <div className="grid justify-items-start gap-3">
              <Button onClick={() => void start(reviewsPath)}>Revisar pedidos pendientes</Button>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" checked={loseResponse} onChange={(event) => setLoseResponse(event.currentTarget.checked)} />
                Simular una respuesta perdida tras guardar en el ERP
              </label>
            </div>
            {tools.length > 0 && (
              <nav aria-label="Herramientas guardadas" className="grid gap-3 border-t border-border pt-5">
                <h2 className="font-semibold">Herramientas guardadas</h2>
                <ul className="grid gap-2">
                  {tools.map((tool) => <li key={tool.id} className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" className="h-auto max-w-full whitespace-normal wrap-anywhere text-left" onClick={() => void start(`${toolsPath}/${encodeURIComponent(tool.id)}/runs`)}>
                      Ejecutar {tool.name}
                    </Button>
                    <span className="text-sm text-muted-foreground">Versión {tool.version}</span>
                  </li>)}
                </ul>
              </nav>
            )}
          </>
        )}
        {review && (
          <>
            <h2 className="text-lg font-semibold">{awaitingOutcome ? "Decisión registrada" : reviewTitles[review.status]}</h2>
            {awaitingOutcome && (
              <div className="grid justify-items-start gap-3">
                <p className="text-sm text-muted-foreground">Fevex aún no ha devuelto el resultado del ERP.</p>
                <Button variant="outline" disabled={busy} onClick={() => void recoverDecision(review)}>Verificar resultado</Button>
              </div>
            )}
            {review.tool && <p className="text-sm text-muted-foreground">{review.tool.name} · Versión {review.tool.version}</p>}
            {review.status === "pending" && <ReviewForm key={review.id} review={review} onDecided={setReview} />}
            {review.outcome && (
              <ul aria-label="Resultado de las reasignaciones" className="grid gap-2 text-sm">
                {review.outcome.assignments.map((item) => <li key={item.orderId}>
                  {item.orderId} · {assigneeName(item.assigneeId)} · {assignmentLabels[item.status]}
                </li>)}
              </ul>
            )}
            <p className="text-sm text-muted-foreground">Reasignaciones registradas en el ERP: <strong>{review.erp.writes.length}</strong></p>
            {review.outcome?.permissionDenied && <p role="alert" className="text-sm text-destructive">El permiso de reasignación cambió durante la ejecución.</p>}
            {review.status === "confirmed" && review.runStatus === "completed" && review.outcome && !review.outcome.permissionDenied &&
              <div><SaveAsTool key={review.id} review={review} /></div>}
          </>
        )}
        {(review || requestedReview) && <a href={menu} className="w-fit text-sm underline underline-offset-4">Volver a las opciones de revisión</a>}
      </section>
    </main>
  );
}

createRoot(document.querySelector("#erp-review")!).render(<ErpReviewPlayground />);
