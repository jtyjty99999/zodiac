import { describe, expect, test } from "vitest";
import {
  canonicalRepoUrl,
  filterTrendItemsByScope,
  heatBand,
  isTrackedTrendItem,
  itemKey,
  normalizeRepoKey,
  parseTrendView,
  slugForRepo,
  trackedRepoKeys,
} from "@/lib/trends/keys";
import type { Harness, TrendItem } from "@/lib/types";

function harness(overrides: Partial<Harness> = {}): Harness {
  return {
    id: 1,
    slug: "repo",
    name: "Repo",
    repoUrl: "https://github.com/owner/repo",
    branch: "main",
    localPath: null,
    sortOrder: 0,
    enabled: true,
    scheduleMode: "daily",
    dailyTime: "03:00",
    backfillDays: 30,
    baselineSha: null,
    lastAttemptAt: null,
    lastSyncAt: null,
    lastSuccessAt: null,
    lastSha: null,
    lastError: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function item(overrides: Partial<TrendItem> = {}): TrendItem {
  return {
    key: "github:owner/repo",
    name: "Repo",
    repoUrl: "https://github.com/owner/repo",
    summary: "一个足够长的趋势分析摘要。",
    heatScore: 70,
    heatReasons: ["讨论增多"],
    links: [{ url: "https://example.com/post", title: "Post", kind: "web" }],
    github: null,
    ...overrides,
  };
}

describe("normalizeRepoKey", () => {
  test("normalizes GitHub URLs regardless of case and .git suffix", () => {
    expect(normalizeRepoKey("https://github.com/Owner/Repo.git")).toBe("github:owner/repo");
    expect(normalizeRepoKey("git@github.com:Owner/Repo.git")).toBe("github:owner/repo");
    expect(normalizeRepoKey("https://github.com/owner/repo/")).toBe("github:owner/repo");
  });

  test("keeps non-GitHub hosts and paths, dropping .git and trailing slashes", () => {
    expect(normalizeRepoKey("https://GitLab.com/Group/Repo.git/")).toBe(
      "repo:gitlab.com/group/repo",
    );
    expect(normalizeRepoKey("git@gitlab.com:Group/Repo.git")).toBe("repo:gitlab.com/group/repo");
  });

  test("rejects unsupported or malformed values", () => {
    expect(normalizeRepoKey("ftp://example.com/a/b")).toBeNull();
    expect(normalizeRepoKey("not a url")).toBeNull();
    expect(normalizeRepoKey("https://example.com")).toBeNull();
  });
});

describe("canonicalRepoUrl", () => {
  test("canonicalizes GitHub URLs and trims non-GitHub paths", () => {
    expect(canonicalRepoUrl("git@github.com:Owner/Repo.git")).toBe("https://github.com/Owner/Repo");
    expect(canonicalRepoUrl("https://GitLab.com/Group/Repo.git/")).toBe(
      "https://gitlab.com/Group/Repo",
    );
  });

  test("rejects unsupported protocols", () => {
    expect(canonicalRepoUrl("file:///etc/passwd")).toBeNull();
    expect(canonicalRepoUrl("https://example.com")).toBeNull();
  });
});

describe("slugForRepo", () => {
  test("derives a lowercase slug from the repository name", () => {
    expect(slugForRepo("https://github.com/owner/My.Repo_Name")).toBe("my-repo-name");
    expect(slugForRepo("https://gitlab.com/group/some_tool")).toBe("some-tool");
  });

  test("fits slug length limits and repairs one-character names", () => {
    expect(slugForRepo("https://github.com/owner/A")).toBe("a-x");
    expect(slugForRepo(`https://github.com/owner/${"x".repeat(60)}`)).toHaveLength(44);
  });

  test("falls back to a hash-derived slug when no name survives", () => {
    expect(slugForRepo("not a url")).toMatch(/^item-[0-9a-f]{6}$/);
  });
});

describe("itemKey", () => {
  test("prefers the repository key and falls back to the name", () => {
    expect(itemKey({ name: "Ignored", repoUrl: "https://github.com/Owner/Repo" })).toBe(
      "github:owner/repo",
    );
    expect(itemKey({ name: "Some Agent!", repoUrl: null })).toBe("name:some-agent");
    expect(itemKey({ name: "!!!", repoUrl: null })).toMatch(/^name:item-[0-9a-f]{6}$/);
  });
});

describe("heatBand", () => {
  test("maps score boundaries to bands", () => {
    expect(heatBand(80)).toEqual({ label: "高热", tone: "danger" });
    expect(heatBand(60)).toEqual({ label: "升温", tone: "warning" });
    expect(heatBand(40)).toEqual({ label: "有讨论", tone: "accent" });
    expect(heatBand(39)).toEqual({ label: "观察", tone: "muted" });
  });
});

describe("tracking and views", () => {
  const tracked = trackedRepoKeys([
    harness(),
    harness({ id: 2, repoUrl: "git@github.com:Other/Tool.git" }),
  ]);

  test("tracks items by normalized repository key", () => {
    expect(
      isTrackedTrendItem(item({ repoUrl: "https://github.com/OWNER/repo.git" }), tracked),
    ).toBe(true);
    expect(isTrackedTrendItem(item({ repoUrl: "https://github.com/new/tool" }), tracked)).toBe(
      false,
    );
    expect(isTrackedTrendItem(item({ repoUrl: null }), tracked)).toBe(false);
  });

  test("filters all/new/tracked views and counts each", () => {
    const items = [
      item(),
      item({ key: "github:new/tool", name: "New", repoUrl: "https://github.com/new/tool" }),
      item({ key: "name:no-repo", name: "NoRepo", repoUrl: null }),
    ];

    expect(filterTrendItemsByScope(items, tracked, "all")).toMatchObject({
      items,
      counts: { all: 3, new: 2, tracked: 1 },
    });
    expect(filterTrendItemsByScope(items, tracked, "new").items.map((entry) => entry.key)).toEqual([
      "github:new/tool",
      "name:no-repo",
    ]);
    expect(
      filterTrendItemsByScope(items, tracked, "tracked").items.map((entry) => entry.key),
    ).toEqual(["github:owner/repo"]);
  });

  test("falls back to all for unknown scopes", () => {
    expect(parseTrendView("tracked")).toBe("tracked");
    expect(parseTrendView("new")).toBe("new");
    expect(parseTrendView("bogus")).toBe("all");
    expect(parseTrendView(undefined)).toBe("all");
  });
});
