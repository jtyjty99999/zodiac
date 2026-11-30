import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Harness } from "@/lib/types";

vi.mock("@/lib/overview/context", () => ({ buildHarnessDigest: vi.fn(() => "DIGEST") }));
vi.mock("@/lib/explore/evidence", () => ({ resolveHarnessSource: vi.fn() }));
vi.mock("@/lib/analysis/claudeJson", () => ({ requestClaudeJson: vi.fn() }));
vi.mock("@/lib/localEngine", () => ({ runLocalEngine: vi.fn() }));
vi.mock("@/lib/git/search", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/git/search")>();
  return { ...actual, readBlob: vi.fn(), searchMirror: vi.fn() };
});
vi.mock("@/lib/git/snapshot", () => ({
  createSnapshotRoot: vi.fn(() => "/tmp/overview-root"),
  createSnapshot: vi.fn(async (_mirror: string, _rev: string, root: string, name: string) => {
    return `${root}/${name}`;
  }),
  removeSnapshot: vi.fn(async () => {}),
  removeSnapshotRoot: vi.fn(async () => {}),
}));

import { requestClaudeJson } from "@/lib/analysis/claudeJson";
import { resolveHarnessSource } from "@/lib/explore/evidence";
import { readBlob, searchMirror } from "@/lib/git/search";
import { createSnapshot, removeSnapshot, removeSnapshotRoot } from "@/lib/git/snapshot";
import { runLocalEngine } from "@/lib/localEngine";
import { generateHarnessOverview, OVERVIEW_EVIDENCE_KEYWORDS } from "@/lib/overview/generate";

const config = { enabled: true, hasKey: true, model: "claude-sonnet-5", maxPerSync: 5 };
const engineSettings = {
  engine: "claude-code" as const,
  command: "claude",
  codexCommand: "codex",
  deepseekCommand: "dsh",
};

const harness: Harness = {
  id: 1,
  slug: "codex",
  name: "Codex",
  repoUrl: "https://github.com/a/codex",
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

const source = { harness, dir: "/tmp/mirror", rev: "a".repeat(40) };
const overviewMd = `${"它把工具调用做成统一的事件流。".repeat(6)}\n关键实现见 [[src/a.ts:2]]。`;

const mocked = {
  requestClaudeJson: vi.mocked(requestClaudeJson),
  runLocalEngine: vi.mocked(runLocalEngine),
  resolveHarnessSource: vi.mocked(resolveHarnessSource),
  readBlob: vi.mocked(readBlob),
  searchMirror: vi.mocked(searchMirror),
  createSnapshot: vi.mocked(createSnapshot),
  removeSnapshot: vi.mocked(removeSnapshot),
  removeSnapshotRoot: vi.mocked(removeSnapshotRoot),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocked.resolveHarnessSource.mockResolvedValue({ ok: true, source });
  mocked.readBlob.mockResolvedValue("line one\nline two\nline three\n");
  vi.mocked(createSnapshot).mockImplementation(
    async (_mirror, _rev, root, name) => `${root}/${name}`,
  );
  mocked.searchMirror.mockResolvedValue({
    rev: source.rev,
    files: [{ path: "src/a.ts", total: 1, snippets: [{ line: 2, text: "tool()" }] }],
    totalFiles: 1,
    totalMatches: 1,
    truncated: false,
    notes: [],
  });
});

describe("generateHarnessOverview", () => {
  test("uses the API and replaces citations with GitHub links", async () => {
    mocked.requestClaudeJson.mockResolvedValue({ overviewMd });

    const outcome = await generateHarnessOverview({} as never, harness, {
      config,
      engineSettings,
    });

    expect(outcome.engine).toBe("claude");
    expect(outcome.rev).toBe(source.rev);
    expect(outcome.markdown).toContain(
      `[src/a.ts:2](https://github.com/a/codex/blob/${source.rev}/src/a.ts#L2)`,
    );
    expect(outcome.evidence).toEqual(["src/a.ts:2"]);
    expect(mocked.runLocalEngine).not.toHaveBeenCalled();
    expect(mocked.searchMirror).toHaveBeenCalledWith(source.dir, source.rev, [
      ...OVERVIEW_EVIDENCE_KEYWORDS,
    ]);
    expect(mocked.requestClaudeJson).toHaveBeenCalledWith(
      expect.objectContaining({
        maxTokens: 2_000,
        timeoutMs: 60_000,
        system: expect.stringContaining("不可信数据"),
        user: expect.stringContaining("DIGEST"),
      }),
    );
  });

  test("degrades unverifiable citations instead of producing dead links", async () => {
    mocked.requestClaudeJson.mockResolvedValue({
      overviewMd: `${"概览正文。".repeat(20)}见 [[src/missing.ts:4]]。`,
    });
    mocked.readBlob.mockResolvedValue(null);

    const outcome = await generateHarnessOverview({} as never, harness, {
      config,
      engineSettings,
    });

    expect(outcome.markdown).toContain("`src/missing.ts:4`");
    expect(outcome.evidence).toEqual([]);
  });

  test("falls back to the local engine when the API returns nothing", async () => {
    mocked.requestClaudeJson.mockResolvedValue(null);
    mocked.runLocalEngine.mockResolvedValue({ overviewMd });

    const outcome = await generateHarnessOverview({} as never, harness, {
      config,
      engineSettings,
    });

    expect(outcome.engine).toBe("claude-code");
    expect(outcome.markdown).toContain("[src/a.ts:2](https://github.com/");
    expect(mocked.runLocalEngine).toHaveBeenCalledWith(
      "claude-code",
      "claude",
      expect.objectContaining({
        cwd: "/tmp/overview-root",
        allowedTools: "Read,Grep,Glob",
        timeoutMs: 300_000,
        prompt: expect.stringContaining("`codex/`"),
      }),
    );
    expect(mocked.removeSnapshot).toHaveBeenCalled();
    expect(mocked.removeSnapshotRoot).toHaveBeenCalledWith("/tmp/overview-root");
  });

  test("falls back to the local engine when the API output is unusable", async () => {
    mocked.requestClaudeJson.mockResolvedValue({ overviewMd: "太短" });
    mocked.runLocalEngine.mockResolvedValue({ overviewMd });

    const outcome = await generateHarnessOverview({} as never, harness, {
      config,
      engineSettings,
    });
    expect(outcome.engine).toBe("claude-code");
  });

  test("reports the local engine label and still cleans the snapshot on failure", async () => {
    mocked.requestClaudeJson.mockResolvedValue(null);
    mocked.runLocalEngine.mockRejectedValue(new Error("not logged in"));

    await expect(
      generateHarnessOverview({} as never, harness, {
        config,
        engineSettings: { ...engineSettings, engine: "codex", command: "codex" },
      }),
    ).rejects.toThrow(/本地 Codex 生成概览失败：not logged in/);
    expect(mocked.removeSnapshot).toHaveBeenCalled();
    expect(mocked.removeSnapshotRoot).toHaveBeenCalled();
  });

  test("explains a missing mirror before touching any engine", async () => {
    mocked.resolveHarnessSource.mockResolvedValue({
      ok: false,
      entry: {
        harnessId: harness.id,
        slug: harness.slug,
        name: harness.name,
        status: "missing",
        rev: null,
        totalFiles: 0,
        totalMatches: 0,
        files: [],
        note: "本地镜像尚未同步，请先在 Harness 管理页同步",
        truncated: false,
      },
    });

    await expect(generateHarnessOverview({} as never, harness, { config })).rejects.toThrow(
      /本地镜像尚未同步/,
    );
    expect(mocked.requestClaudeJson).not.toHaveBeenCalled();
    expect(mocked.runLocalEngine).not.toHaveBeenCalled();
  });
});
