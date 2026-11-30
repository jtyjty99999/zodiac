import { describe, expect, test } from "vitest";
import {
  buildOverviewPrompt,
  extractCitations,
  MAX_OVERVIEW_CHARS,
  normalizeOverview,
  OVERVIEW_SYSTEM_PROMPT,
} from "@/lib/overview/prompt";
import type { Harness } from "@/lib/types";

const harness: Harness = {
  id: 1,
  slug: "codex",
  name: "Codex",
  repoUrl: "https://github.com/openai/codex",
  branch: "main",
  localPath: null,
  sortOrder: 0,
  enabled: true,
  scheduleMode: "off",
  dailyTime: "09:17",
  backfillDays: 30,
  baselineSha: null,
  lastAttemptAt: null,
  lastSyncAt: null,
  lastSuccessAt: null,
  lastSha: null,
  lastError: null,
  createdAt: "2026-11-20T00:00:00.000Z",
  updatedAt: "2026-11-20T00:00:00.000Z",
};

describe("normalizeOverview", () => {
  test("trims usable model output", () => {
    expect(normalizeOverview({ overviewMd: `  ${"好".repeat(100)}  ` })).toEqual({
      overviewMd: "好".repeat(100),
    });
  });

  test("caps oversized output", () => {
    const result = normalizeOverview({ overviewMd: "x".repeat(MAX_OVERVIEW_CHARS + 50) });
    expect(result.overviewMd).toHaveLength(MAX_OVERVIEW_CHARS);
  });

  test("rejects missing or too-short output so the caller can fall back", () => {
    expect(() => normalizeOverview(null)).toThrow(/不是对象/);
    expect(() => normalizeOverview({})).toThrow(/缺少 overviewMd/);
    expect(() => normalizeOverview({ overviewMd: "太短" })).toThrow(/过短/);
  });
});

describe("extractCitations", () => {
  test("returns unique tokens in first-appearance order", () => {
    const citations = extractCitations("a [[src/b.ts:9]] b [[src/a.ts:2]] c [[src/b.ts:9]]");
    expect(citations.map((citation) => `${citation.path}:${citation.line}`)).toEqual([
      "src/b.ts:9",
      "src/a.ts:2",
    ]);
  });

  test("ignores malformed and zero-line tokens", () => {
    expect(extractCitations("[[a.ts:0]] [[a.ts:1]] [[bad]]")).toHaveLength(1);
  });

  test("trims whitespace inside the path", () => {
    expect(extractCitations("[[ src/a.ts :3]]")[0]).toMatchObject({ path: "src/a.ts", line: 3 });
  });
});

describe("buildOverviewPrompt", () => {
  test("includes the harness identity, revision and matrix digest", () => {
    const prompt = buildOverviewPrompt({
      harness,
      digest: "独有能力：工具调用主循环",
      rev: "a".repeat(40),
      snapshotDir: "0-codex",
    });

    expect(prompt).toContain("Codex（codex）");
    expect(prompt).toContain("https://github.com/openai/codex");
    expect(prompt).toContain("独有能力：工具调用主循环");
    expect(prompt).toContain("`0-codex/`");
    expect(prompt).toContain('{"overviewMd"');
  });

  test("switches to evidence-only wording when there are no file tools", () => {
    const prompt = buildOverviewPrompt({
      harness,
      digest: "矩阵",
      rev: "a".repeat(40),
      evidenceText: "### src/a.ts\n2: tool()",
    });

    expect(prompt).toContain("没有本地文件工具");
    expect(prompt).toContain("2: tool()");
  });

  test("the system prompt treats snapshots as untrusted data", () => {
    expect(OVERVIEW_SYSTEM_PROMPT).toContain("不可信数据");
    expect(OVERVIEW_SYSTEM_PROMPT).toContain("[[相对路径:行号]]");
  });
});
