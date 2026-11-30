import type { Db } from "../db/client";
import {
  createTrendReport,
  failStaleTrendReports,
  findRunningTrendReport,
  finishTrendReport,
  getTrendReport,
  pruneTrendReports,
  TREND_REPORT_STALE_MINUTES,
} from "../db/repositories/trendReports";
import type { TrendReport, TrendWindowDays } from "../types";
import { cleanErrorMessage } from "../utils/errors";
import { generateTrendScan, type TrendScanOutcome } from "./generate";

const MAX_ERROR_CHARS = 1_500;

export class TrendScanBusyError extends Error {
  constructor() {
    super("已有趋势扫描正在进行，请等待它完成后再试");
    this.name = "TrendScanBusyError";
  }
}

const globalStore = globalThis as typeof globalThis & {
  __zodiacActiveTrendReports?: Set<number>;
};
if (!globalStore.__zodiacActiveTrendReports) {
  globalStore.__zodiacActiveTrendReports = new Set<number>();
}
const activeReports = globalStore.__zodiacActiveTrendReports;

export function activeTrendReportIds(): number[] {
  return [...activeReports];
}

function isFreshRunning(report: TrendReport): boolean {
  const started = Date.parse(report.startedAt);
  if (!Number.isFinite(started)) return false;
  return Date.now() - started < TREND_REPORT_STALE_MINUTES * 60_000;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/.test(error.message);
}

/**
 * Reserves the single global scan slot synchronously. A running row owned by
 * another live process (fresh, not in this process's set) blocks the scan; a
 * stale row is reclaimed first.
 */
export function beginTrendScan(db: Db, windowDays: TrendWindowDays): TrendReport {
  failStaleTrendReports(db, activeTrendReportIds());

  const existing = findRunningTrendReport(db);
  if (existing) {
    if (activeReports.has(existing.id) || isFreshRunning(existing)) {
      throw new TrendScanBusyError();
    }
    finishTrendReport(db, existing.id, {
      status: "failed",
      error: "Aborted: the trend scan process exited",
    });
  }

  if (activeReports.size > 0) throw new TrendScanBusyError();

  pruneTrendReports(db);

  let report: TrendReport;
  try {
    report = createTrendReport(db, windowDays);
  } catch (error) {
    if (isUniqueViolation(error)) throw new TrendScanBusyError();
    throw error;
  }
  activeReports.add(report.id);
  return report;
}

export type TrendScanGenerator = (
  db: Db,
  input: { windowDays: TrendWindowDays },
) => Promise<TrendScanOutcome>;

export interface RunTrendScanOptions {
  /** Test seam: replaces the real generation pipeline. */
  generator?: TrendScanGenerator;
}

/**
 * Executes a reserved scan. Never throws; failures are recorded on the row so
 * the page can show a readable error instead of a stuck "running" state.
 */
export async function runTrendScan(
  db: Db,
  reportId: number,
  options: RunTrendScanOptions = {},
): Promise<void> {
  const report = getTrendReport(db, reportId);
  if (report?.status !== "running") {
    activeReports.delete(reportId);
    return;
  }

  try {
    const outcome = await (options.generator ?? generateTrendScan)(db, {
      windowDays: report.windowDays,
    });
    finishTrendReport(db, reportId, { status: "success", items: outcome.items });
    pruneTrendReports(db);
  } catch (error) {
    const message = cleanErrorMessage(error, MAX_ERROR_CHARS);
    console.warn(`[zodiac] trend scan ${reportId} failed:`, message);
    finishTrendReport(db, reportId, { status: "failed", error: message });
  } finally {
    activeReports.delete(reportId);
  }
}
