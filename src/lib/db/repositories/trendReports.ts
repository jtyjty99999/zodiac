import type {
  TrendEngine,
  TrendItem,
  TrendLink,
  TrendLinkKind,
  TrendReport,
  TrendReportStatus,
  TrendReportSummary,
  TrendWindowDays,
} from "../../types";
import { nowIso } from "../../utils/time";
import { type Db, getDb } from "../client";

export const TREND_REPORT_STALE_MINUTES = 15;
export const TREND_REPORT_HISTORY_LIMIT = 30;
const MAX_ERROR_CHARS = 1_500;
const LIST_LIMIT_MAX = 1_000;

interface TrendReportRow {
  id: number;
  status: string;
  window_days: number;
  engine: string;
  items: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  updated_at: string;
}

interface TrendReportSummaryRow {
  id: number;
  status: string;
  window_days: number;
  engine: string;
  item_count: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

function parseWindowDays(value: number): TrendWindowDays {
  return value === 3 || value === 7 || value === 14 ? value : 7;
}

function parseStatus(value: string): TrendReportStatus {
  return value === "running" || value === "success" || value === "failed" ? value : "failed";
}

// Only the local Claude Code engine can run web search, so every report is that engine.
const TREND_ENGINE: TrendEngine = "claude-code";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseLink(value: unknown): TrendLink | null {
  if (!isRecord(value)) return null;
  const { url, title, kind } = value;
  if (typeof url !== "string" || typeof title !== "string") return null;
  if (kind !== "x" && kind !== "github" && kind !== "web") return null;
  return { url, title, kind: kind as TrendLinkKind };
}

function parseItem(value: unknown): TrendItem | null {
  if (!isRecord(value)) return null;
  const { key, name, repoUrl, summary, heatScore, heatReasons, links, github } = value;
  if (typeof key !== "string" || key.length === 0) return null;
  if (typeof name !== "string" || name.length === 0) return null;
  if (repoUrl !== null && typeof repoUrl !== "string") return null;
  if (typeof summary !== "string") return null;
  if (typeof heatScore !== "number" || !Number.isFinite(heatScore)) return null;
  if (!Array.isArray(heatReasons) || !heatReasons.every((item) => typeof item === "string")) {
    return null;
  }
  if (!Array.isArray(links)) return null;
  const parsedLinks = links.map(parseLink).filter((link): link is TrendLink => link !== null);

  let stats: TrendItem["github"] = null;
  if (isRecord(github)) {
    const { stars, forks, pushedAt, defaultBranch } = github;
    if (typeof stars === "number" && typeof forks === "number") {
      stats = {
        stars,
        forks,
        pushedAt: typeof pushedAt === "string" ? pushedAt : null,
        defaultBranch: typeof defaultBranch === "string" ? defaultBranch : null,
      };
    }
  }

  return {
    key,
    name,
    repoUrl: typeof repoUrl === "string" ? repoUrl : null,
    summary,
    heatScore,
    heatReasons,
    links: parsedLinks,
    github: stats,
  };
}

/** Items are written by this module; malformed rows (manual edits, old data) read as empty. */
function parseItems(raw: string | null): TrendItem[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.map(parseItem).filter((item): item is TrendItem => item !== null);
  } catch {
    return [];
  }
}

function mapReport(row: TrendReportRow): TrendReport {
  return {
    id: row.id,
    status: parseStatus(row.status),
    windowDays: parseWindowDays(row.window_days),
    engine: TREND_ENGINE,
    items: parseItems(row.items),
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    updatedAt: row.updated_at,
  };
}

export function summarizeTrendReport(report: TrendReport): TrendReportSummary {
  return {
    id: report.id,
    status: report.status,
    windowDays: report.windowDays,
    engine: report.engine,
    itemCount: report.items.length,
    error: report.error,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt,
  };
}

export function createTrendReport(db: Db = getDb(), windowDays: TrendWindowDays): TrendReport {
  const timestamp = nowIso();
  const result = db
    .prepare(
      `INSERT INTO trend_reports (status, window_days, engine, items, started_at, updated_at)
       VALUES ('running', ?, 'claude-code', '[]', ?, ?)`,
    )
    .run(windowDays, timestamp, timestamp);
  const row = db
    .prepare("SELECT * FROM trend_reports WHERE id = ?")
    .get(Number(result.lastInsertRowid)) as TrendReportRow;
  return mapReport(row);
}

export function getTrendReport(db: Db = getDb(), id: number): TrendReport | null {
  const row = db.prepare("SELECT * FROM trend_reports WHERE id = ?").get(id) as
    | TrendReportRow
    | undefined;
  return row ? mapReport(row) : null;
}

export function findRunningTrendReport(db: Db = getDb()): TrendReport | null {
  const row = db
    .prepare("SELECT * FROM trend_reports WHERE status = 'running' ORDER BY id DESC LIMIT 1")
    .get() as TrendReportRow | undefined;
  return row ? mapReport(row) : null;
}

export function getLatestTrendReport(db: Db = getDb()): TrendReport | null {
  const row = db
    .prepare("SELECT * FROM trend_reports ORDER BY started_at DESC, id DESC LIMIT 1")
    .get() as TrendReportRow | undefined;
  return row ? mapReport(row) : null;
}

/** Lists history with a cheap item count and without loading the items snapshot. */
export function listTrendReports(
  db: Db = getDb(),
  limit = TREND_REPORT_HISTORY_LIMIT,
): TrendReportSummary[] {
  const bounded = Math.min(LIST_LIMIT_MAX, Math.max(1, Math.floor(limit)));
  const rows = db
    .prepare(
      `SELECT id, status, window_days, engine,
         CASE WHEN json_valid(items) THEN json_array_length(items) ELSE 0 END AS item_count,
         error, started_at, finished_at
       FROM trend_reports ORDER BY started_at DESC, id DESC LIMIT ?`,
    )
    .all(bounded) as TrendReportSummaryRow[];
  return rows.map((row) => ({
    id: row.id,
    status: parseStatus(row.status),
    windowDays: parseWindowDays(row.window_days),
    engine: TREND_ENGINE,
    itemCount: row.item_count,
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }));
}

export type FinishTrendReportInput =
  | { status: "success"; items: TrendItem[] }
  | { status: "failed"; error: string };

/**
 * Finishes a running report. The status guard keeps a reclaimed (stale) report
 * from being overwritten by a process that finished late.
 */
export function finishTrendReport(
  db: Db = getDb(),
  id: number,
  input: FinishTrendReportInput,
): TrendReport | null {
  const timestamp = nowIso();
  if (input.status === "success") {
    db.prepare(
      `UPDATE trend_reports SET status = 'success', engine = 'claude-code', items = ?,
         error = NULL, finished_at = ?, updated_at = ?
       WHERE id = ? AND status = 'running'`,
    ).run(JSON.stringify(input.items), timestamp, timestamp, id);
  } else {
    db.prepare(
      `UPDATE trend_reports SET status = 'failed', error = ?, finished_at = ?, updated_at = ?
       WHERE id = ? AND status = 'running'`,
    ).run(input.error.slice(0, MAX_ERROR_CHARS), timestamp, timestamp, id);
  }
  return getTrendReport(db, id);
}

/**
 * Marks running rows left behind by an exited process as failed. Reports still
 * executing in this process are excluded.
 */
export function failStaleTrendReports(
  db: Db = getDb(),
  activeIds: number[] = [],
  olderThanMinutes = TREND_REPORT_STALE_MINUTES,
): number {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const active = [...new Set(activeIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
  const exclusion = active.length > 0 ? ` AND id NOT IN (${active.map(() => "?").join(", ")})` : "";
  const result = db
    .prepare(
      `UPDATE trend_reports SET status = 'failed', finished_at = ?, updated_at = ?,
         error = COALESCE(error, 'Aborted: the trend scan process exited')
       WHERE status = 'running' AND started_at < ?${exclusion}`,
    )
    .run(nowIso(), nowIso(), cutoff, ...active);
  return result.changes;
}

/** Keeps the newest finished reports; running reports are never pruned. */
export function pruneTrendReports(db: Db = getDb(), keep = 30): number {
  const bounded = Math.max(1, Math.floor(keep));
  const result = db
    .prepare(
      `DELETE FROM trend_reports
       WHERE status != 'running'
         AND id NOT IN (
           SELECT id FROM trend_reports
           WHERE status != 'running'
           ORDER BY started_at DESC, id DESC
           LIMIT ?
         )`,
    )
    .run(bounded);
  return result.changes;
}
