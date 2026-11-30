import { describe, expect, test } from "vitest";
import { createHarness, listHarnesses } from "@/lib/db/repositories/harnesses";
import { createTrendReport, finishTrendReport } from "@/lib/db/repositories/trendReports";
import {
  TrendItemNotFoundError,
  TrendItemNotTrackableError,
  TrendReportNotFinishedError,
  TrendReportNotFoundError,
  trackTrendItem,
} from "@/lib/trends/track";
import type { TrendItem } from "@/lib/types";
import { makeDb } from "./helpers";

const SUMMARY = "这是一个足够长的趋势分析摘要，用来通过校验。";

function item(overrides: Partial<TrendItem> = {}): TrendItem {
  return {
    key: "github:owner/agent",
    name: "Agent",
    repoUrl: "https://github.com/owner/agent",
    summary: SUMMARY,
    heatScore: 72,
    heatReasons: ["最近一周讨论增多"],
    links: [{ url: "https://example.com/post", title: "Post", kind: "web" }],
    github: {
      stars: 100,
      forks: 5,
      pushedAt: "2026-11-20T00:00:00.000Z",
      defaultBranch: "trunk",
    },
    ...overrides,
  };
}

function successReport(db: ReturnType<typeof makeDb>, items: TrendItem[]) {
  const report = createTrendReport(db, 7);
  return finishTrendReport(db, report.id, { status: "success", items })!;
}

describe("trackTrendItem", () => {
  test("creates a harness from the stored item without syncing", () => {
    const db = makeDb();
    const report = successReport(db, [item()]);

    const result = trackTrendItem(db, report.id, "github:owner/agent");

    expect(result).toMatchObject({ created: true, alreadyTracked: false });
    expect(result.harness).toMatchObject({
      name: "Agent",
      slug: "agent",
      repoUrl: "https://github.com/owner/agent",
      branch: "trunk",
      sortOrder: 1,
      enabled: true,
      scheduleMode: "daily",
    });
    expect(db.prepare("SELECT COUNT(*) AS count FROM sync_runs").get()).toEqual({ count: 0 });
  });

  test("is idempotent for a repository that is already tracked", () => {
    const db = makeDb();
    const existing = createHarness(db, {
      slug: "existing-agent",
      name: "Existing",
      repoUrl: "https://github.com/OWNER/Agent.git",
    }).harness;
    const report = successReport(db, [item()]);

    const result = trackTrendItem(db, report.id, "github:owner/agent");

    expect(result).toMatchObject({ created: false, alreadyTracked: true });
    expect(result.harness.id).toBe(existing.id);
    expect(listHarnesses(db)).toHaveLength(1);
  });

  test("suffixes colliding slugs and keeps increasing sort order", () => {
    const db = makeDb();
    const report = successReport(db, [
      item(),
      item({
        key: "github:other/agent",
        name: "Other Agent",
        repoUrl: "https://github.com/other/agent",
      }),
    ]);

    const first = trackTrendItem(db, report.id, "github:owner/agent");
    const second = trackTrendItem(db, report.id, "github:other/agent");

    expect(first.harness.slug).toBe("agent");
    expect(second.harness.slug).toBe("agent-2");
    expect(second.harness.sortOrder).toBe(first.harness.sortOrder + 1);
  });

  test("rejects missing, unfinished and unknown reports/items", () => {
    const db = makeDb();
    expect(() => trackTrendItem(db, 999, "github:owner/agent")).toThrow(TrendReportNotFoundError);

    const report = successReport(db, [item()]);
    expect(() => trackTrendItem(db, report.id, "github:forged/repo")).toThrow(
      TrendItemNotFoundError,
    );

    const running = createTrendReport(db, 7);
    expect(() => trackTrendItem(db, running.id, "github:owner/agent")).toThrow(
      TrendReportNotFinishedError,
    );
  });

  test("rejects items without a usable repository or Orca entries", () => {
    const db = makeDb();
    const report = successReport(db, [
      item({ key: "name:local", name: "Local", repoUrl: null }),
      item({
        key: "github:some/orca",
        name: "Orca",
        repoUrl: "https://github.com/some/orca",
      }),
      item({
        key: "github:bad/repo",
        name: "Bad",
        repoUrl: "ftp://example.com/a/b",
      }),
    ]);

    expect(() => trackTrendItem(db, report.id, "name:local")).toThrow(TrendItemNotTrackableError);
    expect(() => trackTrendItem(db, report.id, "github:some/orca")).toThrow(
      TrendItemNotTrackableError,
    );
    expect(() => trackTrendItem(db, report.id, "github:bad/repo")).toThrow(
      TrendItemNotTrackableError,
    );
  });
});
