import { describe, expect, test } from "vitest";
import {
  createTrendReport,
  failStaleTrendReports,
  findRunningTrendReport,
  finishTrendReport,
  getLatestTrendReport,
  getTrendReport,
  listTrendReports,
  pruneTrendReports,
  summarizeTrendReport,
} from "@/lib/db/repositories/trendReports";
import type { TrendItem } from "@/lib/types";
import { makeDb } from "./helpers";

function item(overrides: Partial<TrendItem> = {}): TrendItem {
  return {
    key: "github:owner/repo",
    name: "Repo",
    repoUrl: "https://github.com/owner/repo",
    summary: "一个足够长的热度分析摘要，用于通过仓储层校验。",
    heatScore: 70,
    heatReasons: ["近期讨论增多"],
    links: [{ url: "https://example.com/post", title: "Post", kind: "web" }],
    github: null,
    ...overrides,
  };
}

describe("trend report repository", () => {
  test("creates a running report and finds it", () => {
    const db = makeDb();
    const report = createTrendReport(db, 7);

    expect(report).toMatchObject({
      status: "running",
      windowDays: 7,
      engine: "claude-code",
      items: [],
      error: null,
      finishedAt: null,
    });
    expect(findRunningTrendReport(db)?.id).toBe(report.id);
    expect(findRunningTrendReport(db)?.items).toEqual([]);
  });

  test("stores a successful snapshot and computes its summary", () => {
    const db = makeDb();
    const report = createTrendReport(db, 3);
    const finished = finishTrendReport(db, report.id, {
      status: "success",
      items: [item(), item({ key: "github:o/r2", name: "R2" })],
    });

    expect(finished).toMatchObject({ status: "success", error: null });
    expect(finished?.finishedAt).not.toBeNull();
    expect(finished?.items).toHaveLength(2);
    expect(summarizeTrendReport(finished!)).toMatchObject({ itemCount: 2, windowDays: 3 });
  });

  test("records a failure and does not overwrite a reclaimed report", () => {
    const db = makeDb();
    const report = createTrendReport(db, 7);

    finishTrendReport(db, report.id, { status: "failed", error: "CLI 超时" });
    const afterFailure = finishTrendReport(db, report.id, {
      status: "success",
      items: [item()],
    });

    expect(afterFailure).toMatchObject({ status: "failed", error: "CLI 超时", items: [] });
  });

  test("lists history newest first without loading items", () => {
    const db = makeDb();
    const older = createTrendReport(db, 3);
    finishTrendReport(db, older.id, { status: "success", items: [item()] });
    db.prepare("UPDATE trend_reports SET started_at = ? WHERE id = ?").run(
      "2020-01-01T00:00:00.000Z",
      older.id,
    );
    const newer = createTrendReport(db, 7);
    finishTrendReport(db, newer.id, { status: "success", items: [item()] });

    const list = listTrendReports(db);

    expect(list.map((entry) => entry.id)).toEqual([newer.id, older.id]);
    expect(list[0]).toMatchObject({ itemCount: 1, status: "success", windowDays: 7 });
    expect(getLatestTrendReport(db)?.id).toBe(newer.id);
    expect(getTrendReport(db, older.id)?.items).toHaveLength(1);
  });

  test("reclaims stale running reports but keeps active ones", () => {
    const db = makeDb();
    const report = createTrendReport(db, 7);
    db.prepare("UPDATE trend_reports SET started_at = ? WHERE id = ?").run(
      "2020-01-01T00:00:00.000Z",
      report.id,
    );

    expect(failStaleTrendReports(db, [report.id])).toBe(0);
    expect(getTrendReport(db, report.id)?.status).toBe("running");

    expect(failStaleTrendReports(db)).toBe(1);
    expect(getTrendReport(db, report.id)).toMatchObject({
      status: "failed",
      error: "Aborted: the trend scan process exited",
    });
  });

  test("prunes old finished reports but never running ones", () => {
    const db = makeDb();
    const insert = db.prepare(
      `INSERT INTO trend_reports (status, window_days, items, started_at, updated_at)
       VALUES ('success', 7, '[]', ?, ?)`,
    );
    for (let index = 0; index < 35; index += 1) {
      const stamp = new Date(Date.UTC(2026, 0, index + 1)).toISOString();
      insert.run(stamp, stamp);
    }
    const running = createTrendReport(db, 7);

    expect(pruneTrendReports(db, 30)).toBe(5);

    const remaining = db
      .prepare("SELECT COUNT(*) AS count FROM trend_reports WHERE status = 'success'")
      .get() as { count: number };
    expect(remaining.count).toBe(30);
    expect(getTrendReport(db, running.id)?.status).toBe("running");
  });
});
