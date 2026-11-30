import { describe, expect, test, vi } from "vitest";
import {
  createTrendReport,
  finishTrendReport,
  getTrendReport,
} from "@/lib/db/repositories/trendReports";
import {
  activeTrendReportIds,
  beginTrendScan,
  runTrendScan,
  TrendScanBusyError,
} from "@/lib/trends/run";
import type { TrendItem } from "@/lib/types";
import { makeDb } from "./helpers";

const SUMMARY = "这是一个足够长的趋势分析摘要，用来通过校验。";

function item(overrides: Partial<TrendItem> = {}): TrendItem {
  return {
    key: "github:owner/repo",
    name: "Example Agent",
    repoUrl: "https://github.com/owner/repo",
    summary: SUMMARY,
    heatScore: 72,
    heatReasons: ["最近一周讨论增多"],
    links: [{ url: "https://example.com/post", title: "Post", kind: "web" }],
    github: null,
    ...overrides,
  };
}

const outcome = { items: [item()], engine: "claude-code" as const };

/** The active set is process-global; drain it so fresh test DBs restart clean. */
async function settle(db: ReturnType<typeof makeDb>) {
  for (const id of activeTrendReportIds()) {
    await runTrendScan(db, id, { generator: async () => outcome });
  }
}

describe("beginTrendScan", () => {
  test("reserves the single scan slot and rejects a second reservation", async () => {
    const db = makeDb();

    const report = beginTrendScan(db, 7);
    expect(report).toMatchObject({ status: "running", windowDays: 7, engine: "claude-code" });
    expect(activeTrendReportIds()).toContain(report.id);

    expect(() => beginTrendScan(db, 3)).toThrow(TrendScanBusyError);
    await settle(db);
  });

  test("treats a fresh foreign running row as busy but reclaims a stale one", async () => {
    const db = makeDb();
    const foreign = createTrendReport(db, 14);

    expect(() => beginTrendScan(db, 7)).toThrow(TrendScanBusyError);

    db.prepare("UPDATE trend_reports SET started_at = ? WHERE id = ?").run(
      "2020-01-01T00:00:00.000Z",
      foreign.id,
    );

    const report = beginTrendScan(db, 3);
    expect(report.id).not.toBe(foreign.id);
    expect(getTrendReport(db, foreign.id)).toMatchObject({ status: "failed" });
    await settle(db);
  });

  test("blocks while this process still owns a scan id", async () => {
    const db = makeDb();
    const report = beginTrendScan(db, 7);
    db.prepare("DELETE FROM trend_reports WHERE id = ?").run(report.id);

    expect(() => beginTrendScan(db, 7)).toThrow(TrendScanBusyError);

    // Running a missing report clears the stale active id.
    await runTrendScan(db, report.id, { generator: async () => outcome });
    expect(activeTrendReportIds()).not.toContain(report.id);
    expect(beginTrendScan(db, 7).status).toBe("running");
    await settle(db);
  });
});

describe("runTrendScan", () => {
  test("stores a successful outcome and clears the active slot", async () => {
    const db = makeDb();
    const report = beginTrendScan(db, 7);
    const generator = vi.fn(async () => outcome);

    await runTrendScan(db, report.id, { generator });

    expect(generator).toHaveBeenCalledWith(db, { windowDays: 7 });
    expect(getTrendReport(db, report.id)).toMatchObject({
      status: "success",
      error: null,
      items: [expect.objectContaining({ key: "github:owner/repo" })],
    });
    expect(activeTrendReportIds()).not.toContain(report.id);
  });

  test("records a readable failure and leaves older reports intact", async () => {
    const db = makeDb();
    const older = createTrendReport(db, 3);
    finishTrendReport(db, older.id, { status: "success", items: [item()] });
    const report = beginTrendScan(db, 7);

    await runTrendScan(db, report.id, {
      generator: async () => {
        throw new Error("Bearer sk-live-secret 请求失败");
      },
    });

    expect(getTrendReport(db, report.id)).toMatchObject({
      status: "failed",
      error: "Bearer *** 请求失败",
      items: [],
    });
    expect(getTrendReport(db, older.id)).toMatchObject({ status: "success" });
    expect(activeTrendReportIds()).not.toContain(report.id);
  });

  test("does nothing when the report is no longer running", async () => {
    const db = makeDb();
    const report = createTrendReport(db, 7);
    finishTrendReport(db, report.id, { status: "failed", error: "手动中止" });
    const generator = vi.fn(async () => outcome);

    await runTrendScan(db, report.id, { generator });

    expect(generator).not.toHaveBeenCalled();
    expect(getTrendReport(db, report.id)).toMatchObject({ status: "failed", error: "手动中止" });
  });
});
