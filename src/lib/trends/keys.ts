import { createHash } from "node:crypto";
import { parseGithubRepo } from "../git/releases";
import type { Harness, TrendItem } from "../types";

export type TrendViewScope = "all" | "new" | "tracked";

export interface TrendViewCounts {
  all: number;
  new: number;
  tracked: number;
}

export type TrendHeatBandLabel = "观察" | "有讨论" | "升温" | "高热";
export type TrendHeatTone = "muted" | "accent" | "warning" | "danger";

const MAX_SLUG_LENGTH = 44;
const SCP_REPO_PATTERN = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/;

function shortHash(value: string): string {
  return createHash("sha1").update(value).digest("hex").slice(0, 6);
}

function trimRepoPath(pathname: string): string {
  return pathname.replace(/\/+$/, "").replace(/\.git$/i, "");
}

/**
 * Stable identity used to dedupe scan items and to detect already-tracked
 * repositories. Case and a trailing `.git` do not matter.
 */
export function normalizeRepoKey(repoUrl: string): string | null {
  const github = parseGithubRepo(repoUrl.trim());
  if (github) return `github:${github.owner}/${github.repo}`.toLowerCase();

  const scp = SCP_REPO_PATTERN.exec(repoUrl.trim());
  if (scp) return `repo:${scp[1]}/${scp[2]}/${scp[3]}`.toLowerCase();

  try {
    const url = new URL(repoUrl.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "ssh:") {
      return null;
    }
    const path = trimRepoPath(url.pathname);
    if (!path) return null;
    return `repo:${url.hostname.toLowerCase()}${path}`.toLowerCase();
  } catch {
    return null;
  }
}

export function canonicalRepoUrl(repoUrl: string): string | null {
  const trimmed = repoUrl.trim();
  const github = parseGithubRepo(trimmed);
  if (github) return `https://github.com/${github.owner}/${github.repo}`;

  if (SCP_REPO_PATTERN.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "ssh:") {
      return null;
    }
    const path = trimRepoPath(url.pathname);
    if (!path) return null;
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    return null;
  }
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

function fitSlug(base: string, fallbackSeed: string): string {
  let slug = base.slice(0, MAX_SLUG_LENGTH).replace(/-+$/g, "");
  if (slug.length === 0) slug = `item-${shortHash(fallbackSeed)}`;
  if (slug.length === 1) slug = `${slug}-x`;
  return slug;
}

/** Harness slug derived from the repository name, never from model output. */
export function slugForRepo(repoUrl: string): string {
  const github = parseGithubRepo(repoUrl);
  if (github) return fitSlug(slugify(github.repo), repoUrl);

  const scp = SCP_REPO_PATTERN.exec(repoUrl.trim());
  if (scp) return fitSlug(slugify(scp[3]), repoUrl);

  try {
    const url = new URL(repoUrl.trim());
    const segments = trimRepoPath(url.pathname).split("/").filter(Boolean);
    const repo = segments.at(-1) ?? url.hostname;
    return fitSlug(slugify(repo), repoUrl);
  } catch {
    return fitSlug("", repoUrl);
  }
}

export function itemKey(input: { name: string; repoUrl: string | null }): string {
  const repoKey = input.repoUrl ? normalizeRepoKey(input.repoUrl) : null;
  if (repoKey) return repoKey;
  const nameSlug = slugify(input.name);
  return `name:${nameSlug.length > 0 ? fitSlug(nameSlug, input.name) : `item-${shortHash(input.name)}`}`;
}

export function trackedRepoKeys(harnesses: Harness[]): Map<string, Harness> {
  const map = new Map<string, Harness>();
  for (const harness of harnesses) {
    const key = normalizeRepoKey(harness.repoUrl);
    if (key) map.set(key, harness);
  }
  return map;
}

export function isTrackedTrendItem(item: TrendItem, tracked: Map<string, Harness>): boolean {
  if (!item.repoUrl) return false;
  const key = normalizeRepoKey(item.repoUrl);
  return key !== null && tracked.has(key);
}

export function heatBand(score: number): { label: TrendHeatBandLabel; tone: TrendHeatTone } {
  if (score >= 80) return { label: "高热", tone: "danger" };
  if (score >= 60) return { label: "升温", tone: "warning" };
  if (score >= 40) return { label: "有讨论", tone: "accent" };
  return { label: "观察", tone: "muted" };
}

export function filterTrendItemsByScope(
  items: TrendItem[],
  tracked: Map<string, Harness>,
  scope: TrendViewScope,
): { items: TrendItem[]; counts: TrendViewCounts } {
  const trackedItems = items.filter((item) => isTrackedTrendItem(item, tracked));
  const trackedKeys = new Set(trackedItems.map((item) => item.key));
  const newItems = items.filter((item) => !trackedKeys.has(item.key));
  const counts: TrendViewCounts = {
    all: items.length,
    new: newItems.length,
    tracked: trackedItems.length,
  };
  if (scope === "tracked") return { items: trackedItems, counts };
  if (scope === "new") return { items: newItems, counts };
  return { items, counts };
}

export function parseTrendView(value: string | undefined): TrendViewScope {
  return value === "new" || value === "tracked" ? value : "all";
}
