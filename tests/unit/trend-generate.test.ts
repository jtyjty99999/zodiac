import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { generateTrendScan } from "@/lib/trends/generate";
import { enrichTrendItems, fetchRepoTrendStats, normalizeGithubStats } from "@/lib/trends/github";
import type { TrendItem } from "@/lib/types";
import { makeDb } from "../integration/helpers";

const SUMMARY = "这是一个足够长的趋势分析摘要，用来通过校验。";

function rawItem(overrides: Record<string, unknown> = {}) {
  return {
    name: "Example Agent",
    repoUrl: "https://github.com/Owner/Repo",
    summary: SUMMARY,
    heatScore: 72,
    heatReasons: ["最近一周讨论增多"],
    links: [{ url: "https://example.com/post", title: "Post" }],
    ...overrides,
  };
}

function item(overrides: Partial<TrendItem> = {}): TrendItem {
  return {
    key: "github:owner/repo",
    name: "Example Agent",
    repoUrl: "https://github.com/Owner/Repo",
    summary: SUMMARY,
    heatScore: 72,
    heatReasons: [],
    links: [{ url: "https://example.com/post", title: "Post", kind: "web" }],
    github: null,
    ...overrides,
  };
}

function jsonResponse(payload: unknown, ok = true): Response {
  return { ok, json: async () => payload } as Response;
}

const unghPayload = {
  repo: {
    stars: 1_234,
    forks: 56,
    pushedAt: "2026-11-20T10:00:00Z",
    defaultBranch: "main",
  },
};

const apiPayload = {
  stargazers_count: 7_890,
  forks_count: 123,
  pushed_at: "2026-11-21T10:00:00Z",
  default_branch: "trunk",
};

const engineSettings = {
  engine: "codex" as const,
  command: "claude-custom",
  codexCommand: "codex",
  deepseekCommand: "dsh",
};

// tests/setup.ts disables the local Claude engine; scans need it enabled.
beforeEach(() => {
  delete process.env.ZODIAC_LOCAL_CLAUDE;
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.ZODIAC_LOCAL_CLAUDE;
});

describe("github stats", () => {
  test("maps ungh and GitHub API payloads", () => {
    expect(normalizeGithubStats(unghPayload, "ungh")).toEqual({
      stars: 1_234,
      forks: 56,
      pushedAt: "2026-11-20T10:00:00.000Z",
      defaultBranch: "main",
    });
    expect(normalizeGithubStats(apiPayload, "api")).toEqual({
      stars: 7_890,
      forks: 123,
      pushedAt: "2026-11-21T10:00:00.000Z",
      defaultBranch: "trunk",
    });
  });

  test("rejects missing counts and unsafe branches", () => {
    expect(normalizeGithubStats({ repo: {} }, "ungh")).toBeNull();
    expect(normalizeGithubStats(null, "api")).toBeNull();
    expect(
      normalizeGithubStats({ repo: { stars: 1, forks: 0, defaultBranch: "-bad" } }, "ungh"),
    ).toMatchObject({ defaultBranch: null });
  });

  test("only requests GitHub repositories through fixed URLs", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(unghPayload));
    await expect(
      fetchRepoTrendStats("https://gitlab.com/group/repo", { fetchImpl }),
    ).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();

    const stats = await fetchRepoTrendStats("git@github.com:Owner/Repo.git", { fetchImpl });
    expect(stats?.stars).toBe(1_234);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://ungh.cc/repos/Owner/Repo",
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });

  test("falls back to the GitHub API only when a token exists", async () => {
    const failing = vi.fn(async () => {
      throw new Error("offline");
    });
    await expect(
      fetchRepoTrendStats("https://github.com/owner/repo", { fetchImpl: failing }),
    ).resolves.toBeNull();
    expect(failing).toHaveBeenCalledTimes(1);

    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("ungh down"))
      .mockResolvedValueOnce(jsonResponse(apiPayload));
    const stats = await fetchRepoTrendStats("https://github.com/owner/repo", {
      fetchImpl,
      token: "secret-token",
    });
    expect(stats?.stars).toBe(7_890);
    expect(fetchImpl).toHaveBeenLastCalledWith(
      "https://api.github.com/repos/owner/repo",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer secret-token" }),
      }),
    );
  });

  test("enriches GitHub items and leaves other items untouched", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(unghPayload));
    const items = await enrichTrendItems(
      [
        item(),
        item({ key: "name:local", name: "Local", repoUrl: null }),
        item({ key: "repo:gitlab.com/a/b", name: "GitLab", repoUrl: "https://gitlab.com/a/b" }),
      ],
      { fetchImpl, token: null },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(items[0].github?.stars).toBe(1_234);
    expect(items[1].github).toBeNull();
    expect(items[2].github).toBeNull();
  });

  test("keeps the item when stats cannot be fetched", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, false));
    const [enriched] = await enrichTrendItems([item()], { fetchImpl, token: null });
    expect(enriched.github).toBeNull();
  });
});

describe("generateTrendScan", () => {
  test("always runs the local Claude CLI, even when another engine is selected", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(unghPayload));
    let cwdDuringRun = "";
    const runEngine = vi.fn(
      async (_engine: string, _command: string, options: { cwd: string; prompt: string }) => {
        cwdDuringRun = options.cwd;
        expect(fs.existsSync(options.cwd)).toBe(true);
        return { items: [rawItem()] };
      },
    );

    const outcome = await generateTrendScan(
      makeDb(),
      { windowDays: 7, now: new Date("2026-11-27T08:00:00Z") },
      {
        engineSettings,
        runEngine: runEngine as never,
        tracked: [],
        fetchImpl,
        token: null,
      },
    );

    expect(runEngine).toHaveBeenCalledTimes(1);
    const [engine, command, options] = runEngine.mock.calls[0];
    expect(engine).toBe("claude-code");
    expect(command).toBe("claude-custom");
    expect(options).toMatchObject({
      allowedTools: "WebSearch,WebFetch",
      timeoutMs: 420_000,
      systemPrompt: expect.stringContaining("趋势分析师"),
      prompt: expect.stringContaining("最近 7 天"),
    });
    expect(options).toMatchObject({ jsonSchema: expect.objectContaining({ type: "object" }) });

    expect(outcome.engine).toBe("claude-code");
    expect(outcome.items).toHaveLength(1);
    expect(outcome.items[0].github?.stars).toBe(1_234);
    expect(fs.existsSync(cwdDuringRun)).toBe(false);
  });

  test("refuses to run when the local Claude engine is disabled", async () => {
    vi.stubEnv("ZODIAC_LOCAL_CLAUDE", "off");
    const runEngine = vi.fn();

    await expect(
      generateTrendScan(
        makeDb(),
        { windowDays: 3 },
        { runEngine: runEngine as never, tracked: [] },
      ),
    ).rejects.toThrow("趋势雷达需要本地 Claude Code");
    expect(runEngine).not.toHaveBeenCalled();
  });

  test("fails visibly on unusable model output and cleans the temp directory", async () => {
    let cwdDuringRun = "";
    const runEngine = vi.fn(async (_engine: string, _command: string, options: { cwd: string }) => {
      cwdDuringRun = options.cwd;
      return { items: [] };
    });

    await expect(
      generateTrendScan(
        makeDb(),
        { windowDays: 7 },
        { runEngine: runEngine as never, tracked: [], engineSettings, fetchImpl: vi.fn() as never },
      ),
    ).rejects.toThrow("AI 返回的趋势条目均不可用");
    expect(fs.existsSync(cwdDuringRun)).toBe(false);
  });
});
