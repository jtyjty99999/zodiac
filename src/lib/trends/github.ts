import { parseGithubRepo } from "../git/releases";
import type { TrendGithubStats, TrendItem } from "../types";
import { isValidBranch } from "../validation/schemas";

export const GITHUB_STATS_TIMEOUT_MS = 8_000;
export const GITHUB_ENRICH_CONCURRENCY = 4;
const MAX_ENRICHED_ITEMS = 10;

export type GithubStatsSource = "ungh" | "api";

export interface FetchTrendStatsOptions {
  token?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function readPushedAt(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function readBranch(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const branch = value.trim();
  return isValidBranch(branch) ? branch : null;
}

/** Maps an ungh or GitHub API payload to the stats stored on a trend item. */
export function normalizeGithubStats(
  payload: unknown,
  source: GithubStatsSource,
): TrendGithubStats | null {
  if (!isRecord(payload)) return null;
  const repo = source === "ungh" ? payload.repo : payload;
  if (!isRecord(repo)) return null;

  const stars = readCount(source === "ungh" ? repo.stars : repo.stargazers_count);
  const forks = readCount(source === "ungh" ? repo.forks : repo.forks_count);
  if (stars === null || forks === null) return null;

  return {
    stars,
    forks,
    pushedAt: readPushedAt(source === "ungh" ? repo.pushedAt : repo.pushed_at),
    defaultBranch: readBranch(source === "ungh" ? repo.defaultBranch : repo.default_branch),
  };
}

async function getJson(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  headers: Record<string, string>,
): Promise<unknown> {
  const response = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) return null;
  return await response.json();
}

async function fetchUngh(
  owner: string,
  repo: string,
  options: Required<Pick<FetchTrendStatsOptions, "fetchImpl" | "timeoutMs">>,
): Promise<TrendGithubStats | null> {
  const url = `https://ungh.cc/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const payload = await getJson(url, options.fetchImpl, options.timeoutMs, {
    Accept: "application/json",
    "User-Agent": "zodiac-trend-radar",
  });
  return normalizeGithubStats(payload, "ungh");
}

async function fetchGithubApi(
  owner: string,
  repo: string,
  token: string,
  options: Required<Pick<FetchTrendStatsOptions, "fetchImpl" | "timeoutMs">>,
): Promise<TrendGithubStats | null> {
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const payload = await getJson(url, options.fetchImpl, options.timeoutMs, {
    Accept: "application/vnd.github+json",
    "User-Agent": "zodiac-trend-radar",
    "X-GitHub-Api-Version": "2022-11-28",
    Authorization: `Bearer ${token}`,
  });
  return normalizeGithubStats(payload, "api");
}

/**
 * Fetches stars/forks for a GitHub repository. The URL is rebuilt from the
 * parsed owner/repo, so model-provided URLs are never requested directly.
 * Failures (offline, rate limits, unknown repo) yield null.
 */
export async function fetchRepoTrendStats(
  repoUrl: string,
  options: FetchTrendStatsOptions = {},
): Promise<TrendGithubStats | null> {
  const parsed = parseGithubRepo(repoUrl.trim());
  if (!parsed) return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? GITHUB_STATS_TIMEOUT_MS;
  const token = options.token?.trim() || null;

  try {
    const stats = await fetchUngh(parsed.owner, parsed.repo, { fetchImpl, timeoutMs });
    if (stats) return stats;
  } catch {
    // Fall through to the authenticated API when available.
  }

  if (!token) return null;
  try {
    return await fetchGithubApi(parsed.owner, parsed.repo, token, { fetchImpl, timeoutMs });
  } catch {
    return null;
  }
}

export type EnrichTrendItemsOptions = FetchTrendStatsOptions;

/** Adds GitHub stats to GitHub-backed items, four requests at a time. */
export async function enrichTrendItems(
  items: TrendItem[],
  options: EnrichTrendItemsOptions = {},
): Promise<TrendItem[]> {
  const targets = items.slice(0, MAX_ENRICHED_ITEMS);
  const enriched = new Array<TrendItem | null>(targets.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < targets.length) {
      const index = cursor;
      cursor += 1;
      const item = targets[index];
      if (!item.repoUrl || !parseGithubRepo(item.repoUrl)) {
        enriched[index] = item;
        continue;
      }
      const github = await fetchRepoTrendStats(item.repoUrl, options);
      enriched[index] = { ...item, github };
    }
  }

  const workers = Array.from({ length: Math.min(GITHUB_ENRICH_CONCURRENCY, targets.length) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return enriched.filter((item): item is TrendItem => item !== null);
}
