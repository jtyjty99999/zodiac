import type { Db } from "../db/client";
import { getHarnessById } from "../db/repositories/harnesses";
import {
  failStaleHarnessOverviews,
  finishHarnessOverview,
  getHarnessOverview,
  HARNESS_OVERVIEW_STALE_MINUTES,
  markHarnessOverviewRunning,
} from "../db/repositories/harnessOverviews";
import type { Harness, HarnessOverview } from "../types";
import { cleanErrorMessage } from "../utils/errors";
import { generateHarnessOverview, type HarnessOverviewOutcome } from "./generate";

const MAX_ERROR_CHARS = 1_500;

export class HarnessOverviewBusyError extends Error {
  constructor() {
    super("该 harness 的概览正在生成中，请等待它完成后再试");
    this.name = "HarnessOverviewBusyError";
  }
}

export class HarnessOverviewNotFoundError extends Error {
  constructor(harnessId: number) {
    super(`Harness 不存在：${harnessId}`);
    this.name = "HarnessOverviewNotFoundError";
  }
}

const globalStore = globalThis as typeof globalThis & {
  __zodiacActiveOverviews?: Set<number>;
};
if (!globalStore.__zodiacActiveOverviews) {
  globalStore.__zodiacActiveOverviews = new Set<number>();
}
const activeOverviews = globalStore.__zodiacActiveOverviews;

export function activeHarnessOverviewIds(): number[] {
  return [...activeOverviews];
}

function isFreshRunning(overview: HarnessOverview): boolean {
  const started = Date.parse(overview.startedAt);
  if (!Number.isFinite(started)) return false;
  return Date.now() - started < HARNESS_OVERVIEW_STALE_MINUTES * 60_000;
}

/**
 * Reserves a harness's overview slot synchronously. Generations are mutually
 * exclusive per harness; different harnesses may run in parallel.
 */
export function beginHarnessOverview(db: Db, harnessId: number): HarnessOverview {
  const harness = getHarnessById(db, harnessId);
  if (!harness) throw new HarnessOverviewNotFoundError(harnessId);

  const existing = getHarnessOverview(db, harnessId);
  if (existing?.status === "running") {
    if (activeOverviews.has(harnessId)) throw new HarnessOverviewBusyError();
    if (isFreshRunning(existing)) {
      // Another process may still be working on it; do not steal the slot.
      throw new HarnessOverviewBusyError();
    }
    finishHarnessOverview(db, harnessId, {
      status: "failed",
      error: "Aborted: the overview process exited",
    });
  }

  failStaleHarnessOverviews(db, [...activeOverviews]);

  const overview = markHarnessOverviewRunning(db, harnessId);
  activeOverviews.add(harnessId);
  return overview;
}

export type HarnessOverviewGenerator = (
  db: Db,
  harness: Harness,
) => Promise<HarnessOverviewOutcome>;

export interface RunHarnessOverviewOptions {
  /** Test seam: replaces the real generation pipeline. */
  generator?: HarnessOverviewGenerator;
}

/**
 * Executes a reserved overview. Never throws; failures are recorded on the row
 * (a previous successful text stays intact) so the UI can show what happened.
 */
export async function runHarnessOverview(
  db: Db,
  harnessId: number,
  options: RunHarnessOverviewOptions = {},
): Promise<void> {
  const overview = getHarnessOverview(db, harnessId);
  if (overview?.status !== "running") {
    activeOverviews.delete(harnessId);
    return;
  }

  try {
    const harness = getHarnessById(db, harnessId);
    if (!harness) throw new Error("Harness 已被删除");
    const outcome = await (options.generator ?? generateHarnessOverview)(db, harness);
    finishHarnessOverview(db, harnessId, {
      status: "success",
      engine: outcome.engine,
      rev: outcome.rev,
      overviewMd: outcome.markdown,
      evidence: outcome.evidence,
      error: null,
    });
  } catch (error) {
    const message = cleanErrorMessage(error, MAX_ERROR_CHARS);
    console.warn(`[zodiac] harness overview ${harnessId} failed:`, message);
    finishHarnessOverview(db, harnessId, { status: "failed", error: message });
  } finally {
    activeOverviews.delete(harnessId);
  }
}
