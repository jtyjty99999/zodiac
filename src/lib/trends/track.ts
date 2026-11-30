import type { Db } from "../db/client";
import { createHarness, getHarnessBySlug, listHarnesses } from "../db/repositories/harnesses";
import { getTrendReport } from "../db/repositories/trendReports";
import { parseGithubRepo } from "../git/releases";
import type { Harness } from "../types";
import { isValidRepoUrl } from "../validation/schemas";
import { canonicalRepoUrl, normalizeRepoKey, slugForRepo, trackedRepoKeys } from "./keys";

export const MAX_SLUG_ATTEMPTS = 98;
const MAX_SLUG_LENGTH = 50;

export class TrendReportNotFoundError extends Error {
  constructor(reportId: number) {
    super(`趋势报告不存在：${reportId}`);
    this.name = "TrendReportNotFoundError";
  }
}

export class TrendReportNotFinishedError extends Error {
  constructor() {
    super("该趋势报告尚未完成，暂时不能加入跟踪");
    this.name = "TrendReportNotFinishedError";
  }
}

export class TrendItemNotFoundError extends Error {
  constructor(key: string) {
    super(`趋势条目不存在：${key}`);
    this.name = "TrendItemNotFoundError";
  }
}

export class TrendItemNotTrackableError extends Error {
  constructor(message = "该条目没有可跟踪的仓库地址") {
    super(message);
    this.name = "TrendItemNotTrackableError";
  }
}

export interface TrackTrendItemResult {
  harness: Harness;
  created: boolean;
  alreadyTracked: boolean;
}

function isForbiddenItem(name: string, repoUrl: string): boolean {
  if (name.toLowerCase() === "orca") return true;
  const github = parseGithubRepo(repoUrl);
  return github?.repo.toLowerCase() === "orca";
}

function nextSortOrder(db: Db): number {
  const row = db
    .prepare("SELECT COALESCE(MAX(sort_order), 0) AS maxOrder FROM harnesses")
    .get() as {
    maxOrder: number;
  };
  return row.maxOrder + 1;
}

function freeSlug(db: Db, base: string): string {
  if (!getHarnessBySlug(db, base)) return base;
  for (let attempt = 2; attempt < MAX_SLUG_ATTEMPTS + 2; attempt += 1) {
    const suffix = `-${attempt}`;
    const candidate = `${base.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/g, "")}${suffix}`;
    if (!getHarnessBySlug(db, candidate)) return candidate;
  }
  throw new Error("无法为新的 Harness 生成唯一 slug");
}

/**
 * Adds a scanned item to tracking. The item is looked up by its stored key, so
 * the client can never inject a repository URL, name or slug.
 */
export function trackTrendItem(db: Db, reportId: number, key: string): TrackTrendItemResult {
  const report = getTrendReport(db, reportId);
  if (!report) throw new TrendReportNotFoundError(reportId);
  if (report.status !== "success") throw new TrendReportNotFinishedError();

  const item = report.items.find((entry) => entry.key === key);
  if (!item) throw new TrendItemNotFoundError(key);
  if (!item.repoUrl || !isValidRepoUrl(item.repoUrl)) throw new TrendItemNotTrackableError();

  const repoUrl = canonicalRepoUrl(item.repoUrl);
  if (!repoUrl) throw new TrendItemNotTrackableError();
  if (isForbiddenItem(item.name, repoUrl)) {
    throw new TrendItemNotTrackableError("该条目不能被加入跟踪");
  }

  const repoKey = normalizeRepoKey(repoUrl);
  if (!repoKey) throw new TrendItemNotTrackableError();

  const tracked = trackedRepoKeys(listHarnesses(db));
  const existing = tracked.get(repoKey);
  if (existing) return { harness: existing, created: false, alreadyTracked: true };

  const create = db.transaction((): TrackTrendItemResult => {
    const slug = freeSlug(db, slugForRepo(repoUrl));
    const result = createHarness(db, {
      slug,
      name: item.name,
      repoUrl,
      branch: item.github?.defaultBranch ?? "main",
      sortOrder: nextSortOrder(db),
      enabled: true,
      scheduleMode: "daily",
    });
    if (!result.created) throw new Error("无法创建 Harness：slug 已被占用");
    return { harness: result.harness, created: true, alreadyTracked: false };
  });
  return create();
}
