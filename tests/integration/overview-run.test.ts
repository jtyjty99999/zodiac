import { describe, expect, test, vi } from "vitest";
import { createHarness } from "@/lib/db/repositories/harnesses";
import {
  finishHarnessOverview,
  getHarnessOverview,
  markHarnessOverviewRunning,
} from "@/lib/db/repositories/harnessOverviews";
import {
  activeHarnessOverviewIds,
  beginHarnessOverview,
  HarnessOverviewBusyError,
  HarnessOverviewNotFoundError,
  runHarnessOverview,
} from "@/lib/overview/run";
import { makeDb } from "./helpers";

const REV = "a".repeat(40);

function seeded() {
  const db = makeDb();
  const codex = createHarness(db, {
    slug: "run-codex",
    name: "Codex",
    repoUrl: "https://github.com/a/codex",
  }).harness;
  const pi = createHarness(db, {
    slug: "run-pi",
    name: "Pi",
    repoUrl: "https://github.com/a/pi",
  }).harness;
  return { db, codex, pi };
}

const outcome = {
  markdown: "概览正文",
  evidence: ["src/a.ts:2"],
  rev: REV,
  engine: "claude" as const,
};

/** The active set is process-global; drain it so fresh test DBs restart clean. */
async function settle(db: ReturnType<typeof makeDb>) {
  for (const id of activeHarnessOverviewIds()) {
    await runHarnessOverview(db, id, { generator: async () => outcome });
  }
}

describe("beginHarnessOverview", () => {
  test("reserves a running row and rejects a second reservation", async () => {
    const { db, codex } = seeded();

    const overview = beginHarnessOverview(db, codex.id);
    expect(overview.status).toBe("running");
    expect(activeHarnessOverviewIds()).toContain(codex.id);

    expect(() => beginHarnessOverview(db, codex.id)).toThrow(HarnessOverviewBusyError);
    await settle(db);
  });

  test("allows different harnesses to generate in parallel", async () => {
    const { db, codex, pi } = seeded();
    beginHarnessOverview(db, codex.id);
    expect(beginHarnessOverview(db, pi.id).status).toBe("running");
    expect(activeHarnessOverviewIds()).toEqual(expect.arrayContaining([codex.id, pi.id]));
    await settle(db);
  });

  test("treats a fresh foreign running row as busy but reclaims a stale one", async () => {
    const { db, codex } = seeded();
    markHarnessOverviewRunning(db, codex.id);

    // Not in this process's active set, but started moments ago.
    expect(() => beginHarnessOverview(db, codex.id)).toThrow(HarnessOverviewBusyError);

    db.prepare("UPDATE harness_overviews SET started_at = ? WHERE harness_id = ?").run(
      "2020-01-01T00:00:00.000Z",
      codex.id,
    );
    expect(beginHarnessOverview(db, codex.id).status).toBe("running");
    await settle(db);
  });

  test("rejects an unknown harness", () => {
    const { db } = seeded();
    expect(() => beginHarnessOverview(db, 999)).toThrow(HarnessOverviewNotFoundError);
  });
});

describe("runHarnessOverview", () => {
  test("stores a successful outcome and clears the active slot", async () => {
    const { db, codex } = seeded();
    beginHarnessOverview(db, codex.id);
    const generator = vi.fn(async () => outcome);

    await runHarnessOverview(db, codex.id, { generator });

    expect(generator).toHaveBeenCalledTimes(1);
    expect(getHarnessOverview(db, codex.id)).toMatchObject({
      status: "success",
      engine: "claude",
      rev: REV,
      overviewMd: "概览正文",
      evidence: ["src/a.ts:2"],
      error: null,
    });
    expect(activeHarnessOverviewIds()).not.toContain(codex.id);
  });

  test("records a failure without losing the previous text", async () => {
    const { db, codex } = seeded();
    markHarnessOverviewRunning(db, codex.id);
    finishHarnessOverview(db, codex.id, {
      status: "success",
      engine: "codex",
      rev: REV,
      overviewMd: "旧概览",
      evidence: ["src/a.ts:2"],
    });
    const before = getHarnessOverview(db, codex.id);

    beginHarnessOverview(db, codex.id);
    await runHarnessOverview(db, codex.id, {
      generator: async () => {
        throw new Error("镜像损坏");
      },
    });

    expect(getHarnessOverview(db, codex.id)).toMatchObject({
      status: "failed",
      error: "镜像损坏",
      overviewMd: "旧概览",
      rev: REV,
      engine: "codex",
      updatedAt: before?.updatedAt,
    });
    expect(activeHarnessOverviewIds()).not.toContain(codex.id);
  });

  test("does nothing when the row is no longer running", async () => {
    const { db, codex } = seeded();
    const generator = vi.fn(async () => outcome);

    await runHarnessOverview(db, codex.id, { generator });

    expect(generator).not.toHaveBeenCalled();
    expect(getHarnessOverview(db, codex.id)).toBeNull();
  });

  test("fails cleanly when the harness was deleted mid-run", async () => {
    const { db, codex } = seeded();
    beginHarnessOverview(db, codex.id);
    db.prepare("DELETE FROM harnesses WHERE id = ?").run(codex.id);
    const generator = vi.fn(async () => outcome);

    await runHarnessOverview(db, codex.id, { generator });

    expect(generator).not.toHaveBeenCalled();
    expect(getHarnessOverview(db, codex.id)).toBeNull();
    expect(activeHarnessOverviewIds()).not.toContain(codex.id);
  });
});
