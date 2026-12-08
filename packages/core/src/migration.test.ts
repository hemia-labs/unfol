import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { migrateSpec, type DiagnosticCode, type SpecMigration } from "./index";

// Migration diagnostics must not widen validation or mount error unions.
// @ts-expect-error "MIGRATION_FAILED" belongs to MigrationDiagnosticCode.
const validationOnly: DiagnosticCode = "MIGRATION_FAILED";
void validationOnly;

// TypeScript rejects an async migration before it can reach the runtime guard.
// @ts-expect-error Migration steps must return a spec synchronously.
const asynchronousType: SpecMigration["migrate"] = async spec => spec;
void asynchronousType;

const saved = {
  schemaVersion: "1.1",
  state: { draft: "unsaved note" },
  root: {
    type: "Panel",
    children: [
      { type: "Editor", bind: { value: "state.draft" } },
      { type: "Button", on: { press: { action: "orders.oldSave", args: { note: { from: "state.draft" } } } } },
    ],
  },
};

const upgrade: SpecMigration = {
  from: "1.1",
  to: "1.2",
  migrate(spec) {
    const next = structuredClone(spec);
    next.schemaVersion = "1.2";
    next.id = "orders";
    next.catalogVersion = "orders/2";
    next.root.children![1]!.on!.press!.action = "orders.save";
    return next;
  },
};

describe("migrateSpec", () => {
  it("applies explicit upgrades and preserves saved state", () => {
    const result = migrateSpec(saved, { to: "1.2", migrations: [upgrade] });

    expect(result).toMatchObject({
      ok: true,
      applied: ["1.1->1.2"],
      spec: {
        schemaVersion: "1.2",
        id: "orders",
        catalogVersion: "orders/2",
        state: { draft: "unsaved note" },
        root: { children: [{}, { on: { press: { action: "orders.save" } } }] },
      },
    });
  });

  it("chains migrations and leaves an already current spec untouched", () => {
    const first: SpecMigration = {
      from: "1.0", to: "1.1",
      migrate: spec => ({ ...spec, schemaVersion: "1.1" }),
    };
    const current = migrateSpec({ ...saved, schemaVersion: "1.0" }, {
      to: "1.2", migrations: [first, upgrade],
    });
    expect(current).toMatchObject({ ok: true, applied: ["1.0->1.1", "1.1->1.2"] });

    const migrate = vi.fn(upgrade.migrate);
    expect(migrateSpec(saved, { to: "1.1", migrations: [{ ...upgrade, migrate }] })).toMatchObject({
      ok: true, applied: [],
    });
    expect(migrate).not.toHaveBeenCalled();
  });

  it("requires an explicit migration for every hop", () => {
    expect(migrateSpec(saved, { to: "1.2" })).toEqual({
      ok: false,
      diagnostic: {
        code: "MIGRATION_REQUIRED",
        path: "schemaVersion",
        reference: "1.1",
        message: 'No migration from schemaVersion "1.1" to "1.2".',
      },
    });
  });

  it("reports the target version as unsupported", () => {
    expect(migrateSpec(saved, { to: "9.9" })).toMatchObject({
      ok: false, diagnostic: { code: "UNSUPPORTED_SCHEMA_VERSION", reference: "9.9" },
    });
  });

  it.each([
    ["returns the wrong version", () => saved, "returned schemaVersion"],
    ["returns an invalid spec", (spec: typeof saved) => ({ ...spec, schemaVersion: "1.2", root: { props: {} } }), "produced an invalid spec"],
    ["throws", () => { throw new Error("Provider not configured"); }, "Provider not configured"],
  ])("reports a migration that %s", (_, migrate, message) => {
    const result = migrateSpec(saved, {
      to: "1.2",
      migrations: [{ from: "1.1", to: "1.2", migrate: migrate as unknown as SpecMigration["migrate"] }],
    });

    expect(result).toMatchObject({
      ok: false, diagnostic: { code: "MIGRATION_FAILED", reference: "1.1->1.2", message: expect.stringContaining(message) },
    });
  });

  it("rejects a circular migration chain", () => {
    const result = migrateSpec(saved, {
      to: "1.2",
      migrations: [
        { from: "1.1", to: "1.0", migrate: spec => ({ ...spec, schemaVersion: "1.0" }) },
        { from: "1.0", to: "1.1", migrate: spec => ({ ...spec, schemaVersion: "1.1" }) },
      ],
    });

    expect(result).toMatchObject({
      ok: false, diagnostic: { code: "MIGRATION_FAILED", message: expect.stringContaining("circular") },
    });
  });

  it("isolates each migration with a deep copy of the saved version", () => {
    const shared = { draft: { note: "saved" } };
    const older = { ...saved, state: shared };
    const previous = { ...saved, state: shared };
    const mutateAndFail: SpecMigration = {
      from: "1.1",
      to: "1.2",
      migrate(spec) {
        (spec.state!.draft as { note: string }).note = "mutated";
        throw new Error("Migration failed after editing state");
      },
    };

    expect(migrateSpec(older, { to: "1.2", migrations: [mutateAndFail] })).toMatchObject({ ok: false });
    expect(migrateSpec(previous, { to: "1.2", migrations: [mutateAndFail] })).toMatchObject({ ok: false });
    expect(shared).toEqual({ draft: { note: "saved" } });
  });

  it("rejects asynchronous migrations without an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const result = migrateSpec(saved, {
        to: "1.2",
        migrations: [{
          from: "1.1",
          to: "1.2",
          migrate: (() => Promise.reject(new Error("late failure"))) as unknown as SpecMigration["migrate"],
        }],
      });
      expect(result).toMatchObject({
        ok: false,
        diagnostic: { code: "MIGRATION_FAILED", message: expect.stringContaining("synchronously") },
      });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("suppresses a rejected Promise subclass created in another realm", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const crossRealm = runInNewContext(`
        class LatePromise extends Promise {}
        new LatePromise((resolve, reject) => reject(new Error("late cross-realm failure")));
      `);
      const result = migrateSpec(saved, {
        to: "1.2",
        migrations: [{
          from: "1.1",
          to: "1.2",
          migrate: (() => crossRealm) as unknown as SpecMigration["migrate"],
        }],
      });
      expect(result).toMatchObject({
        ok: false,
        diagnostic: { code: "MIGRATION_FAILED", message: expect.stringContaining("synchronously") },
      });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("consumes a rejected promise whose own then getter throws", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      let reads = 0;
      const promise = Promise.reject(new Error("late local failure"));
      Object.defineProperty(promise, "then", {
        configurable: true,
        get() { reads += 1; throw new Error("then getter"); },
      });
      const result = migrateSpec(saved, {
        to: "1.2",
        migrations: [{
          from: "1.1", to: "1.2",
          migrate: (() => promise) as unknown as SpecMigration["migrate"],
        }],
      });
      expect(result).toMatchObject({
        ok: false,
        diagnostic: { code: "MIGRATION_FAILED", message: expect.stringContaining("synchronously") },
      });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(reads).toBe(0);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("consumes a rejected cross-realm subclass whose then getter throws", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const probe = runInNewContext(`
        class LatePromise extends Promise {}
        let reads = 0;
        const promise = new LatePromise((resolve, reject) => reject(new Error("late external failure")));
        Object.defineProperty(promise, "then", {
          configurable: true,
          get() { reads += 1; throw new Error("then getter"); },
        });
        ({ promise, reads: () => reads });
      `);
      const result = migrateSpec(saved, {
        to: "1.2",
        migrations: [{
          from: "1.1", to: "1.2",
          migrate: (() => probe.promise) as unknown as SpecMigration["migrate"],
        }],
      });
      expect(result).toMatchObject({
        ok: false,
        diagnostic: { code: "MIGRATION_FAILED", message: expect.stringContaining("synchronously") },
      });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(probe.reads()).toBe(0);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("does not execute a then getter while rejecting an invalid migration result", () => {
    let reads = 0;
    const output = {
      schemaVersion: "1.2",
      root: { type: "Panel" },
      get then() { reads += 1; return undefined; },
    };
    const result = migrateSpec(saved, {
      to: "1.2",
      migrations: [{
        from: "1.1", to: "1.2",
        migrate: (() => output) as unknown as SpecMigration["migrate"],
      }],
    });

    expect(result).toMatchObject({
      ok: false, diagnostic: { code: "MIGRATION_FAILED", message: expect.stringContaining("invalid spec") },
    });
    expect(reads).toBe(0);
  });

  it("reports an unreadable migration result instead of throwing", () => {
    const { proxy, revoke } = Proxy.revocable({ schemaVersion: "1.2" }, {});
    revoke();
    expect(migrateSpec(saved, {
      to: "1.2",
      migrations: [{
        from: "1.1",
        to: "1.2",
        migrate: (() => proxy) as unknown as SpecMigration["migrate"],
      }],
    })).toMatchObject({
      ok: false, diagnostic: { code: "MIGRATION_FAILED", message: expect.stringContaining("no schemaVersion") },
    });
  });

  it("validates the saved spec before running host code", () => {
    expect(migrateSpec({ ...saved, schemaVersion: "9.9" }, { to: "1.2", migrations: [upgrade] })).toMatchObject({
      ok: false, diagnostic: { code: "UNSUPPORTED_SCHEMA_VERSION" },
    });
  });
});
