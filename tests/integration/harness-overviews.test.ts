import { describe, expect, test } from "vitest";
import { createHarness, deleteHarness } from "@/lib/db/repositories/harnesses";
import {
  failStaleHarnessOverviews,
  finishHarnessOverview,
  getHarnessOverview,
  HARNESS_OVERVIEW_STALE_MINUTES,
  listHarnessOverviews,
  markHarnessOverviewRunning,
} from "@/lib/db/repositories/harnessOverviews";
import { makeDb } from "./helpers";

function seeded() {
  const db = makeDb();
  const codex = createHarness(db, {
    slug: "overview-codex",
    name: "Codex",
    repoUrl: "https://github.com/a/codex",
  }).harness;
  const pi = createHarness(db, {
    slug: "overview-pi",
    name: "Pi",
    repoUrl: "https://github.com/a/pi",
  }).harness;
  return { db, codex, pi };
}

const REV = "a".repeat(40);

describe("harness overviews repository", () => {
  test("reserves a slot and records a successful overview", () => {
    const { db, codex } = seeded();

    const running = markHarnessOverviewRunning(db, codex.id);
    expect(running).toMatchObject({
      harnessId: codex.id,
      status: "running",
      overviewMd: null,
      error: null,
      finishedAt: null,
    });

    const stored = finishHarnessOverview(db, codex.id, {
      status: "success",
      engine: "claude-code",
      rev: REV,
      overviewMd: "一段概览",
      evidence: ["src/a.ts:2", "src/b.ts:9"],
    });
    expect(stored).toMatchObject({
      status: "success",
      engine: "claude-code",
      rev: REV,
      overviewMd: "一段概览",
      evidence: ["src/a.ts:2", "src/b.ts:9"],
    });
    expect(stored?.finishedAt).not.toBeNull();
    expect(stored?.updatedAt).toBe(stored?.finishedAt);
    expect(listHarnessOverviews(db)).toHaveLength(1);
  });

  test("keeps the previous text when a regeneration fails", () => {
    const { db, codex } = seeded();
    markHarnessOverviewRunning(db, codex.id);
    finishHarnessOverview(db, codex.id, {
      status: "success",
      engine: "claude",
      rev: REV,
      overviewMd: "旧概览",
      evidence: ["src/a.ts:2"],
    });
    const before = getHarnessOverview(db, codex.id);

    markHarnessOverviewRunning(db, codex.id);
    const running = getHarnessOverview(db, codex.id);
    expect(running).toMatchObject({
      status: "running",
      overviewMd: "旧概览",
      rev: REV,
      engine: "claude",
      error: null,
    });
    // Reserving a new run must not pretend the old text was regenerated.
    expect(running?.updatedAt).toBe(before?.updatedAt);

    const failed = finishHarnessOverview(db, codex.id, {
      status: "failed",
      error: "CLI 不可用",
    });
    expect(failed).toMatchObject({
      status: "failed",
      error: "CLI 不可用",
      overviewMd: "旧概览",
      rev: REV,
      engine: "claude",
      updatedAt: before?.updatedAt,
    });
  });

  test("reclaims stale running rows but not active ones", () => {
    const { db, codex, pi } = seeded();
    markHarnessOverviewRunning(db, codex.id);
    markHarnessOverviewRunning(db, pi.id);
    db.prepare("UPDATE harness_overviews SET started_at = ? WHERE harness_id IN (?, ?)").run(
      "2020-01-01T00:00:00.000Z",
      codex.id,
      pi.id,
    );

    expect(failStaleHarnessOverviews(db, [pi.id])).toBe(1);
    expect(getHarnessOverview(db, codex.id)?.status).toBe("failed");
    expect(getHarnessOverview(db, pi.id)?.status).toBe("running");

    // A fresh running row is not old enough to reclaim.
    const fresh = markHarnessOverviewRunning(db, codex.id);
    const ageMs = Date.now() - Date.parse(fresh.startedAt);
    expect(ageMs).toBeLessThan(HARNESS_OVERVIEW_STALE_MINUTES * 60_000);
    expect(failStaleHarnessOverviews(db, [pi.id])).toBe(0);
    expect(getHarnessOverview(db, codex.id)?.status).toBe("running");
    expect(getHarnessOverview(db, pi.id)?.status).toBe("running");
  });

  test("removes the overview when the harness is deleted", () => {
    const { db, codex } = seeded();
    markHarnessOverviewRunning(db, codex.id);
    finishHarnessOverview(db, codex.id, {
      status: "success",
      engine: "claude",
      rev: REV,
      overviewMd: "概览",
      evidence: [],
    });
    expect(getHarnessOverview(db, codex.id)).not.toBeNull();

    expect(deleteHarness(db, codex.id)).toBe(true);
    expect(getHarnessOverview(db, codex.id)).toBeNull();
  });
});
