import type { FeatureAuditEngine, HarnessOverview, HarnessOverviewStatus } from "../../types";
import { nowIso } from "../../utils/time";
import { type Db, getDb } from "../client";

interface HarnessOverviewRow {
  id: number;
  harness_id: number;
  status: HarnessOverviewStatus;
  engine: FeatureAuditEngine | null;
  rev: string | null;
  overview_md: string | null;
  evidence: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  updated_at: string;
}

const RUNNING = "running";
const STALE_MINUTES = 15;

/** A running row older than this is treated as abandoned by its process. */
export const HARNESS_OVERVIEW_STALE_MINUTES = STALE_MINUTES;

function parseEvidence(value: string | null): string[] {
  if (!value) return [];
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function mapOverview(row: HarnessOverviewRow): HarnessOverview {
  return {
    id: row.id,
    harnessId: row.harness_id,
    status: row.status,
    engine: row.engine,
    rev: row.rev,
    overviewMd: row.overview_md,
    evidence: parseEvidence(row.evidence),
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    updatedAt: row.updated_at,
  };
}

export function getHarnessOverview(db: Db = getDb(), harnessId: number): HarnessOverview | null {
  const row = db.prepare("SELECT * FROM harness_overviews WHERE harness_id = ?").get(harnessId) as
    | HarnessOverviewRow
    | undefined;
  return row ? mapOverview(row) : null;
}

export function listHarnessOverviews(db: Db = getDb()): HarnessOverview[] {
  const rows = db
    .prepare("SELECT * FROM harness_overviews ORDER BY harness_id")
    .all() as HarnessOverviewRow[];
  return rows.map(mapOverview);
}

/**
 * Reserves the harness's overview slot. A previous successful text (and its
 * engine/rev/updated_at) is kept so the UI can keep showing it while the new
 * generation runs — and after a failed regeneration.
 */
export function markHarnessOverviewRunning(db: Db = getDb(), harnessId: number): HarnessOverview {
  const now = nowIso();
  db.prepare(
    `INSERT INTO harness_overviews (harness_id, status, started_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(harness_id) DO UPDATE SET
       status = excluded.status,
       started_at = excluded.started_at,
       error = NULL,
       finished_at = NULL`,
  ).run(harnessId, RUNNING, now, now);

  const overview = getHarnessOverview(db, harnessId);
  if (!overview) throw new Error("Failed to persist harness overview");
  return overview;
}

export interface FinishHarnessOverviewInput {
  status: "success" | "failed";
  engine?: FeatureAuditEngine | null;
  rev?: string | null;
  overviewMd?: string | null;
  evidence?: string[] | null;
  error?: string | null;
}

export function finishHarnessOverview(
  db: Db = getDb(),
  harnessId: number,
  input: FinishHarnessOverviewInput,
): HarnessOverview | null {
  const now = nowIso();
  if (input.status === "success") {
    db.prepare(
      `UPDATE harness_overviews SET
         status = 'success', engine = ?, rev = ?, overview_md = ?, evidence = ?,
         error = NULL, finished_at = ?, updated_at = ?
       WHERE harness_id = ?`,
    ).run(
      input.engine ?? null,
      input.rev ?? null,
      input.overviewMd ?? null,
      input.evidence && input.evidence.length > 0 ? input.evidence.join("\n") : null,
      now,
      now,
      harnessId,
    );
  } else {
    db.prepare(
      `UPDATE harness_overviews SET status = 'failed', error = ?, finished_at = ?
       WHERE harness_id = ?`,
    ).run(input.error ?? null, now, harnessId);
  }
  return getHarnessOverview(db, harnessId);
}

/**
 * Reclaims rows orphaned by a restart. Harnesses generating in this process are
 * exempt. Returns the number of rows failed.
 */
export function failStaleHarnessOverviews(
  db: Db = getDb(),
  activeHarnessIds: number[] = [],
  olderThanMinutes = STALE_MINUTES,
): number {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const rows = db
    .prepare("SELECT harness_id FROM harness_overviews WHERE status = ? AND started_at < ?")
    .all(RUNNING, cutoff) as Array<{ harness_id: number }>;
  const active = new Set(activeHarnessIds);
  let failed = 0;
  for (const row of rows) {
    if (active.has(row.harness_id)) continue;
    const result = db
      .prepare(
        `UPDATE harness_overviews SET status = 'failed', error = ?, finished_at = ?
         WHERE harness_id = ? AND status = ?`,
      )
      .run("Aborted: the overview process exited", nowIso(), row.harness_id, RUNNING);
    failed += result.changes;
  }
  return failed;
}
