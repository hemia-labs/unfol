export type ActionContext = { idempotencyKey: string; signal?: AbortSignal };
export type ActionStatus = "idle" | "pending" | "success" | "conflict" | "error";
/** Host policy for one registered action. */
export type ActionPolicy = {
  /** Abort `context.signal` when the view or keyed row that dispatched a tracked action is disposed. */
  cancellable?: boolean;
  /** Reuse the idempotency key after an uncertain failure. Defaults to true. */
  retryable?: boolean;
};
type StatusPublisher = (status: ActionStatus, slot: string) => void;

type Submission = {
  signature: string;
  context: Pick<ActionContext, "idempotencyKey">;
  order: number;
  outcome: "uncertain" | "confirmed" | "conflict";
};
type Receipt = { submission: Submission; events: Set<string> };

type Attempt = {
  slot: string;
  event?: string;
  receipt?: Receipt;
  status: ActionStatus;
  statusRemoved?: boolean;
  controller?: AbortController;
  cancellable?: boolean;
};

// Encode the payload the handler receives. Tags keep collections distinct from ordinary
// records and arrays. Sorted record keys also make reference IDs stable across revisions.
function actionSignature(name: string, args: Record<string, unknown>): string {
  const seen = new Map<object, number>();
  function encode(value: unknown): unknown {
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number") return Object.is(value, -0) ? ["number", "-0"] : ["number", String(value)];
    if (typeof value === "bigint") return ["bigint", String(value)];
    if (value === undefined) return ["undefined"];
    if (typeof value !== "object") throw new TypeError(`Unsupported tracked action argument: ${typeof value}.`);

    const reference = seen.get(value);
    if (reference !== undefined) return ["ref", reference];
    seen.set(value, seen.size);
    if (value instanceof Map) return ["map", Array.from(value, ([key, item]) => [encode(key), encode(item)])];
    if (value instanceof Set) return ["set", Array.from(value, encode)];
    if (value instanceof Date) return ["date", value.getTime()];
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (!array && prototype !== null && prototype !== Object.prototype) {
      throw new TypeError(`Unsupported tracked action argument: ${Object.prototype.toString.call(value)}.`);
    }
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record).sort().map(key => [key, encode(record[key])]);
    return array ? ["array", value.length, entries] : ["record", entries];
  }
  return JSON.stringify([name, encode(args)]);
}

function idempotencyKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // getRandomValues is also available on ordinary HTTP origins.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function isConflict(error: unknown): boolean {
  try {
    return error !== null && typeof error === "object" && "code" in error && error.code === "CONFLICT";
  } catch {
    return false;
  }
}

/** Removed editors can keep a receipt for a later retry, but only a bounded history. */
const MAX_RETIRED_RECEIPTS = 64;

/** Each view or keyed record owns its invocation history. The host enforces the key at the write boundary. */
export class ActionTracker {
  private attempts = new Map<string, Attempt>();
  private displaced = new Map<string, Attempt>();
  private assignedSlots?: ReadonlyMap<string, string>;
  private retirements = new Map<string, number>();
  private retirementVersion = 0;
  private version = 0;

  prepareRevision(state: Record<string, unknown>, slotsForRevision: () => ReadonlyMap<string, string>) {
    const version = this.version;
    let slots: ReadonlyMap<string, string> | undefined;
    const moves = new Map<Attempt, string>();
    const restored: Attempt[] = [];
    const destinations = new Map<string, Attempt>();
    for (const attempt of this.attempts.values()) {
      const pending = attempt.status === "pending";
      if (attempt.event === undefined || (!pending && !attempt.receipt)) continue;
      const slot = (slots ??= slotsForRevision()).get(attempt.event);
      if (slot === undefined) continue;
      if (!Object.hasOwn(state, slot) || typeof state[slot] !== "string") continue;
      if (slot === attempt.slot) {
        if (pending && attempt.statusRemoved) restored.push(attempt);
        continue;
      }
      const other = destinations.get(slot);
      if (other && (!pending || other.status === "pending")) continue;
      if (other) moves.delete(other);
      moves.set(attempt, slot);
      destinations.set(slot, attempt);
    }
    if (this.displaced.size) slots ??= slotsForRevision();
    // Plan the full exchange so a pending action can move without discarding a relocating receipt.
    let blocked: boolean;
    do {
      blocked = false;
      for (const [attempt, slot] of moves) {
        const occupant = this.attempts.get(slot);
        if (!occupant || moves.has(occupant)) continue;
        if (attempt.status === "pending" && occupant.status !== "pending") continue;
        moves.delete(attempt);
        blocked = true;
      }
    } while (blocked);
    const updates = new Map<string, ActionStatus>();
    for (const attempt of moves.keys()) {
      if (Object.hasOwn(state, attempt.slot) && state[attempt.slot] === attempt.status) {
        updates.set(attempt.slot, "idle");
      }
    }
    for (const [attempt, slot] of moves) {
      if (attempt.status === "pending") updates.set(slot, "pending");
    }
    for (const attempt of restored) updates.set(attempt.slot, "pending");
    let candidate = state;
    for (const [slot, status] of updates) {
      if (state[slot] === status) continue;
      if (candidate === state) candidate = { ...state };
      candidate[slot] = status;
    }
    return {
      state: candidate,
      updates,
      isCurrent: () => this.version === version,
      commit: (state: Record<string, unknown>) => {
        const previousSlots = this.assignedSlots;
        this.assignedSlots = slots;
        if (slots) this.recordRetirements(previousSlots, slots);
        if (moves.size || restored.length) this.version++;
        for (const attempt of this.attempts.values()) this.splitReceipt(attempt, moves.get(attempt) ?? attempt.slot);
        for (const attempt of moves.keys()) this.attempts.delete(attempt.slot);
        for (const [attempt, slot] of moves) {
          attempt.slot = slot;
          attempt.statusRemoved = attempt.status !== "pending";
          this.placeAttempt(attempt, true);
        }
        for (const attempt of restored) attempt.statusRemoved = false;
        this.rejoinReceipts();
        this.retain(state);
      },
    };
  }

  retain(state: Record<string, unknown>): void {
    for (const [slot, attempt] of this.attempts) {
      if (Object.hasOwn(state, slot) && typeof state[slot] === "string") continue;
      // Hiding the status does not reset a write that may already have committed.
      if (attempt.status === "pending" || attempt.receipt) {
        attempt.statusRemoved = true;
      } else this.attempts.delete(slot);
    }
    this.trimRetired();
  }

  /** Signal host cancellation when the view or row that dispatched pending actions is disposed. */
  abort(): void {
    for (const attempt of new Set([...this.attempts.values(), ...this.displaced.values()])) {
      if (attempt.status === "pending" && attempt.cancellable) attempt.controller?.abort();
    }
  }

  hasPendingCancellable(): boolean {
    for (const attempt of new Set([...this.attempts.values(), ...this.displaced.values()])) {
      if (attempt.status === "pending" && attempt.cancellable) return true;
    }
    return false;
  }

  private recordRetirements(previous: ReadonlyMap<string, string> | undefined, next: ReadonlyMap<string, string>): void {
    const events = new Set<string>(this.retirements.keys());
    for (const event of previous?.keys() ?? []) events.add(event);
    for (const event of next.keys()) events.add(event);
    for (const attempt of [...this.attempts.values(), ...this.displaced.values()]) {
      if (attempt.event !== undefined) events.add(attempt.event);
      for (const event of attempt.receipt?.events ?? []) events.add(event);
    }
    for (const event of events) {
      if (next.get(event) !== undefined) this.retirements.delete(event);
      else if (previous?.get(event) !== undefined || !this.retirements.has(event)) {
        this.retirements.set(event, ++this.retirementVersion);
      }
    }
  }

  private isLive(attempt: Attempt): boolean {
    if (!this.assignedSlots) return true;
    if (attempt.event !== undefined && this.assignedSlots.get(attempt.event) !== undefined) return true;
    for (const event of attempt.receipt?.events ?? []) {
      if (this.assignedSlots.get(event) !== undefined) return true;
    }
    return false;
  }

  private forget(attempt: Attempt): void {
    if (this.attempts.get(attempt.slot) === attempt) this.attempts.delete(attempt.slot);
    for (const [event, value] of this.displaced) if (value === attempt) this.displaced.delete(event);
  }

  private trimEventHistory(): void {
    const slots = this.assignedSlots;
    if (!slots) return;
    const attempts = [...new Set([...this.attempts.values(), ...this.displaced.values()])];
    const entries: { event: string; live: boolean; retiredAt: number }[] = [];
    for (const attempt of attempts) {
      const receipt = attempt.receipt;
      if (!receipt) continue;
      for (const event of receipt.events) {
        const live = slots.get(event) !== undefined;
        if (!live && !this.retirements.has(event)) {
          this.retirements.set(event, ++this.retirementVersion);
        }
        entries.push({ event, live, retiredAt: this.retirements.get(event) ?? 0 });
      }
    }
    const retired = entries.filter(entry => !entry.live)
      .sort((a, b) => a.retiredAt - b.retiredAt);
    const keep = new Set(entries.filter(entry => entry.live).map(entry => entry.event));
    let retiredKept = 0;
    // Keep the most recently retired associations up to the scope-wide budget.
    for (let index = retired.length - 1; index >= 0 && retiredKept < MAX_RETIRED_RECEIPTS; index--) {
      const entry = retired[index]!;
      if (keep.has(entry.event)) continue;
      keep.add(entry.event);
      retiredKept++;
    }
    // Pending retries can keep older receipts until they settle.
    for (const attempt of attempts) {
      if (attempt.status === "pending" && attempt.event !== undefined) keep.add(attempt.event);
    }
    for (const attempt of attempts) {
      const receipt = attempt.receipt;
      if (!receipt) continue;
      const next = new Set<string>();
      const dropped: string[] = [];
      for (const event of receipt.events) {
        if (keep.has(event)) next.add(event);
        else dropped.push(event);
      }
      if (next.size !== receipt.events.size) {
        receipt.events.clear();
        for (const event of next) receipt.events.add(event);
      }
      for (const event of dropped) {
        if (this.displaced.get(event) === attempt) this.displaced.delete(event);
      }
      if (!receipt.events.size) {
        // A receipt without any event association cannot prove the next
        // invocation is the same write. Drop it, and remove any displaced
        // index that still points at it, so a new button saves again.
        attempt.receipt = undefined;
        if (attempt.status === "pending") {
          for (const [event, value] of this.displaced) if (value === attempt) this.displaced.delete(event);
        } else this.forget(attempt);
        continue;
      }
      if (attempt.status === "pending") continue;
      if (attempt.event === undefined || !receipt.events.has(attempt.event)) {
        let replacement: string | undefined;
        for (const event of receipt.events) {
          if (slots.get(event) !== undefined) { replacement = event; break; }
        }
        attempt.event = replacement ?? receipt.events.values().next().value;
      }
    }
    const retained = new Set<string>(slots.keys());
    for (const attempt of attempts) {
      // A pending event has no receipt yet. Preserve its retirement date
      // until its result can enter the ordinary history.
      if (attempt.status === "pending" && attempt.event !== undefined) retained.add(attempt.event);
      for (const event of attempt.receipt?.events ?? []) retained.add(event);
    }
    for (const event of this.retirements.keys()) {
      if (!retained.has(event)) this.retirements.delete(event);
    }
  }

  private trimRetired(): void {
    if (!this.assignedSlots) return;
    this.trimEventHistory();
    // The event budget already bounds retired history. Keep every attempt
    // that still owns a retained event and drop only empty, settled attempts.
    for (const attempt of [...this.attempts.values(), ...this.displaced.values()]) {
      if (this.isLive(attempt) || attempt.status === "pending") continue;
      if (!attempt.receipt?.events.size) this.forget(attempt);
    }
  }

  private lostSlot(attempt: Attempt): boolean {
    return attempt.event !== undefined && this.assignedSlots !== undefined &&
      this.assignedSlots.get(attempt.event) !== attempt.slot;
  }

  private displace(attempt: Attempt): void {
    for (const event of attempt.receipt?.events ?? []) {
      this.displaced.delete(event);
      this.displaced.set(event, attempt);
    }
    // The global event budget trims retired associations. Never evict an
    // active event here just because displaced contains many live entries.
  }

  private splitReceipt(attempt: Attempt, slot: string, movingEvent = attempt.event): void {
    const receipt = attempt.receipt;
    if (!receipt || receipt.submission.outcome === "conflict") return;
    let separated: Map<string, Set<string>> | undefined;
    for (const event of receipt.events) {
      const target = event === movingEvent ? slot : this.assignedSlots?.get(event) ?? attempt.slot;
      if (target === slot) continue;
      const groups = separated ??= new Map();
      let events = groups.get(target);
      if (!events) groups.set(target, events = new Set());
      events.add(event);
    }
    if (!separated) return;
    // Keep the same backend result across fields, with independent history for later writes.
    const retained = new Set(receipt.events);
    for (const [target, events] of separated) {
      for (const event of events) retained.delete(event);
      this.displace({ slot: target, event: events.values().next().value, receipt: { submission: receipt.submission, events },
        status: receipt.submission.outcome === "confirmed" ? "success" : "error", statusRemoved: true });
    }
    attempt.receipt = retained.size ? { submission: receipt.submission, events: retained } : undefined;
    this.version++;
  }

  private placeAttempt(attempt: Attempt, moving = false): void {
    const occupant = this.attempts.get(attempt.slot);
    if (occupant?.event !== undefined && occupant.event !== attempt.event && occupant.status !== "pending" &&
      occupant.receipt && (moving || this.lostSlot(occupant))) {
      // A receipt can outlive the field it occupied while its event waits for another field.
      this.displace(occupant);
    }
    this.attempts.set(attempt.slot, attempt);
  }

  private pendingAt(slot: string): Attempt | undefined {
    const current = this.attempts.get(slot);
    if (current?.status === "pending") return current;
    if (!this.assignedSlots) return;
    for (const attempt of this.attempts.values()) {
      if (attempt.status === "pending" && attempt.event !== undefined && this.assignedSlots.get(attempt.event) === slot) return attempt;
    }
  }

  private rejoinReceipts(): void {
    const slots = this.assignedSlots;
    if (!slots) return;
    const bySlot = new Map<string, Map<Attempt, string[]>>();
    for (const attempt of new Set([...this.attempts.values(), ...this.displaced.values()])) {
      const { receipt, status } = attempt;
      if (!receipt || status === "pending" || receipt.submission.outcome === "conflict") continue;
      for (const event of receipt.events) {
        const slot = slots.get(event);
        if (slot === undefined) continue;
        let group = bySlot.get(slot);
        if (!group) bySlot.set(slot, group = new Map());
        let events = group.get(attempt);
        if (!events) group.set(attempt, events = []);
        events.push(event);
      }
    }
    for (const [slot, group] of bySlot) {
      const current = this.attempts.get(slot);
      if ((group.size === 1 && current && group.has(current)) || this.pendingAt(slot)) continue;
      let latest: Submission | undefined;
      const joined = new Set<string>();
      for (const [attempt, events] of group) {
        const receipt = attempt.receipt!;
        // A new key supersedes older writes in the shared field. A retry keeps its original order.
        if (!latest || receipt.submission.order > latest.order) {
          latest = receipt.submission;
          joined.clear();
        }
        for (const event of events) {
          if (receipt.submission === latest) joined.add(event);
          receipt.events.delete(event);
          if (this.displaced.get(event) === attempt) this.displaced.delete(event);
        }
        attempt.event = receipt.events.values().next().value;
        if (!receipt.events.size && this.attempts.get(attempt.slot) === attempt) this.attempts.delete(attempt.slot);
      }
      const submission = latest!;
      this.placeAttempt({ slot, event: joined.values().next().value, receipt: { submission, events: joined },
        status: current?.status ?? (submission.outcome === "confirmed" ? "success" : "error"), statusRemoved: current?.statusRemoved ?? !current }, true);
      this.version++;
    }
  }

  private selectAttempt(slot: string, event: string | undefined, publish: StatusPublisher): Attempt | undefined {
    const current = this.attempts.get(slot);
    if (event === undefined || current?.status === "pending") return current;
    const pending = this.pendingAt(slot);
    if (!pending && (current?.event === event || current?.receipt?.events.has(event))) return current;
    let previous = pending ?? this.displaced.get(event);
    if (!previous) {
      for (const attempt of this.attempts.values()) {
        if (attempt.event !== event && (attempt.status === "pending" || !attempt.receipt?.events.has(event))) continue;
        previous = attempt;
        break;
      }
    }
    if (!previous) return current && this.lostSlot(current) ? undefined : current;
    if (this.attempts.get(previous.slot) === previous) {
      if (previous.status === "pending") publish("idle", previous.slot);
      this.attempts.delete(previous.slot);
    }
    for (const participant of previous.receipt?.events ?? []) {
      if (this.displaced.get(participant) === previous) this.displaced.delete(participant);
    }
    const movingEvent = pending?.event ?? event;
    this.splitReceipt(previous, slot, movingEvent);
    previous.slot = slot;
    previous.event = movingEvent;
    previous.statusRemoved = true;
    this.placeAttempt(previous, true);
    return previous;
  }

  async run(
    slot: string, name: string, args: Record<string, unknown>,
    invoke: (context: ActionContext) => void | Promise<void>,
    publish: StatusPublisher,
    event?: string,
    policy?: ActionPolicy,
  ): Promise<void> {
    const retryable = policy?.retryable !== false;
    const cancellable = policy?.cancellable === true;
    this.version++;
    const old = this.selectAttempt(slot, event, publish);
    if (old?.status === "pending") {
      if (old.statusRemoved) {
        publish(old.status, slot);
        old.statusRemoved = false;
      }
      return;
    }
    const receipt = old?.receipt?.submission.outcome === "conflict" ? undefined : old?.receipt;
    let signature: string;
    try {
      signature = actionSignature(name, args);
    } catch (error) {
      this.placeAttempt({ slot, event: receipt?.events.values().next().value ?? event, receipt, status: "error" });
      publish("error", slot);
      throw error;
    }
    const signatureMatch = receipt?.submission.signature === signature ? receipt : undefined;
    if (old && signatureMatch?.submission.outcome === "confirmed") {
      if (old.status !== "success" || old.statusRemoved) publish("success", slot);
      if (event !== undefined) signatureMatch.events.add(event);
      old.status = "success";
      old.statusRemoved = false;
      return;
    }
    // A host that forbids retries accepts a new write after an uncertain one,
    // but only associations already in this field at the start follow it.
    const matching = retryable ? signatureMatch : undefined;
    const inherited = !retryable && signatureMatch ? new Set(signatureMatch.events) : undefined;
    const submission: Submission = matching?.submission ?? {
      signature, context: { idempotencyKey: idempotencyKey() }, order: this.version, outcome: "uncertain",
    };
    const events = new Set((matching ?? signatureMatch)?.events);
    if (event !== undefined) events.add(event);
    const controller = new AbortController();
    const attempt: Attempt = {
      slot, event, receipt: matching ? { submission, events } : receipt, status: "pending",
      controller, cancellable,
    };
    this.placeAttempt(attempt);
    let invoked = false;
    try {
      publish("pending", slot);
      invoked = true;
      await invoke(cancellable ? { ...submission.context, signal: controller.signal } : submission.context);
      submission.outcome = "confirmed";
      attempt.status = "success";
    } catch (error) {
      attempt.status = invoked && isConflict(error) ? "conflict" : "error";
      if (attempt.status === "conflict" && matching && submission.outcome !== "confirmed") {
        submission.outcome = "conflict";
        if (attempt.receipt?.submission === submission) attempt.receipt = undefined;
      }
      throw error;
    } finally {
      attempt.controller = undefined;
      // Only the latest write that may have committed can reuse its receipt.
      // Re-read the retained associations now: trimming during the await must
      // not resurrect an event that already left the retirement budget.
      if (invoked && attempt.status !== "conflict" && attempt.receipt?.submission !== submission) {
        const retained = new Set<string>();
        if (signatureMatch && !matching) {
          // A revision can split the previous uncertain receipt while this
          // replacement waits. Claim its associations only when they were part
          // of this field when the replacement started; never steal a field
          // that was already separated, and never restore a trimmed event.
          for (const candidate of new Set([...this.attempts.values(), ...this.displaced.values()])) {
            const receipt = candidate.receipt;
            if (!receipt || receipt.submission !== signatureMatch.submission) continue;
            for (const event of receipt.events) {
              if (!inherited?.has(event)) continue;
              retained.add(event);
              receipt.events.delete(event);
            }
            if (!receipt.events.size && candidate !== attempt && candidate.status !== "pending") this.forget(candidate);
          }
        } else if (signatureMatch) {
          for (const event of attempt.receipt?.events ?? []) retained.add(event);
        }
        if (event !== undefined) retained.add(event);
        attempt.receipt = { submission, events: retained };
      }
      if (attempt.receipt) attempt.event = attempt.receipt.events.values().next().value;
      this.version++;
      try {
        if (this.attempts.get(attempt.slot) === attempt) {
          const waiting = this.pendingAt(attempt.slot);
          if (waiting?.event !== undefined) {
            this.selectAttempt(attempt.slot, waiting.event, publish);
            publish("pending", attempt.slot);
            waiting.statusRemoved = false;
          } else publish(attempt.status, attempt.slot);
        }
      } finally {
        this.rejoinReceipts();
        this.trimRetired();
      }
    }
  }
}
