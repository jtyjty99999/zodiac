import { describe, expect, test } from "vitest";
import {
  getFeatureByKey,
  setFeatureSupport,
  upsertFeatureDetail,
  upsertTaxonomy,
} from "@/lib/db/repositories/catalog";
import { createExploration, finishExploration } from "@/lib/db/repositories/explorations";
import { createHarness } from "@/lib/db/repositories/harnesses";
import {
  finishHarnessOverview,
  markHarnessOverviewRunning,
} from "@/lib/db/repositories/harnessOverviews";
import { createWriting } from "@/lib/db/repositories/writings";
import type { ExplorationEvidence } from "@/lib/types";
import {
  buildWritingContext,
  resolveWritingScope,
  SourceExplorationUnavailableError,
} from "@/lib/writings/context";
import { makeDb } from "../integration/helpers";

const DAY = "2026-11-01";

function seedCatalog(db: ReturnType<typeof makeDb>) {
  const { harness: claude } = createHarness(db, {
    slug: "claude-code",
    name: "Claude Code",
    repoUrl: "https://github.com/anthropics/claude-code",
  });
  const { harness: other } = createHarness(db, {
    slug: "other-agent",
    name: "Other Agent",
    repoUrl: "https://github.com/example/other-agent",
  });
  const { harness: orca } = createHarness(db, {
    slug: "orca-cli",
    name: "Orca",
    repoUrl: "https://github.com/example/orca-cli",
  });

  upsertTaxonomy(db, {
    modules: [{ key: "context", name: "上下文", sortOrder: 1 }],
    features: [{ key: "context.compaction", module: "context", name: "上下文压缩" }],
  });
  const feature = getFeatureByKey(db, "context.compaction");
  if (!feature) throw new Error("feature missing");

  setFeatureSupport(db, feature.id, claude.id, { status: "yes", updatedDay: DAY });
  setFeatureSupport(db, feature.id, other.id, { status: "partial", updatedDay: DAY });
  upsertFeatureDetail(db, feature.id, claude.id, {
    detailMd: "CLAUDE_DETAIL 通过 /compact 手动触发，并在超限时自动摘要。",
    updatedDay: DAY,
  });
  upsertFeatureDetail(db, feature.id, other.id, {
    detailMd: "OTHER_DETAIL 只在达到阈值时截断旧消息。",
    updatedDay: DAY,
  });
  return { claude, other, orca, feature };
}

function evidence(claudeId: number, featureId: number): ExplorationEvidence {
  return {
    generatedAt: "2026-11-01T00:00:00.000Z",
    patterns: ["compact"],
    harnesses: [
      {
        harnessId: claudeId,
        slug: "claude-code",
        name: "Claude Code",
        status: "ok",
        rev: "abcdef1234567890",
        totalFiles: 1,
        totalMatches: 2,
        files: [
          {
            path: "src/compact.ts",
            total: 2,
            snippets: [{ line: 10, text: "SNIPPET_UNIQUE compactContext()" }],
          },
        ],
        note: null,
        truncated: false,
      },
    ],
    relatedFeatures: [
      {
        featureId,
        key: "context.compaction",
        name: "上下文压缩",
        support: { "claude-code": "yes", "other-agent": "partial" },
      },
    ],
    truncated: false,
  };
}

describe("buildWritingContext", () => {
  test("reuses a source exploration's report, evidence and catalog details", () => {
    const db = makeDb();
    const { claude, other, orca, feature } = seedCatalog(db);
    const exploration = createExploration(db, {
      proposition: "上下文压缩如何实现",
      harnessIds: [claude.id, other.id],
      keywords: ["compact"],
      matchedFeatures: [{ id: feature.id, key: feature.key, name: feature.name }],
    });
    finishExploration(db, exploration.id, {
      status: "success",
      engine: "claude-code",
      reportMd: "# 报告\n\nREPORT_UNIQUE 对比了两个实现。",
      evidence: evidence(claude.id, feature.id),
    });

    const writing = createWriting(db, {
      topic: "上下文压缩怎么用",
      sourceExplorationId: exploration.id,
      harnessIds: [claude.id, other.id, orca.id],
      extraInstructions: "多讲真实场景",
      promptSnapshot: "prompt",
    });
    const context = buildWritingContext(db, writing);

    expect(context.harnessIds).toEqual([claude.id, other.id]);
    expect(context.contextMd).toContain("REPORT_UNIQUE");
    expect(context.contextMd).toContain("SNIPPET_UNIQUE");
    expect(context.contextMd).toContain("src/compact.ts");
    expect(context.contextMd).toContain("CLAUDE_DETAIL");
    expect(context.contextMd).toContain("OTHER_DETAIL");
    expect(context.contextMd).toContain("部分支持");
    expect(context.contextMd).toContain("多讲真实场景");
    expect(context.contextMd).not.toContain("Orca");
  });

  test("matches catalog features from the topic and includes harness overviews", () => {
    const db = makeDb();
    const { claude } = seedCatalog(db);
    markHarnessOverviewRunning(db, claude.id);
    finishHarnessOverview(db, claude.id, {
      status: "success",
      overviewMd: "OVERVIEW_UNIQUE 这是一个 agent harness。",
      rev: "abcdef1234567890",
    });

    const writing = createWriting(db, {
      topic: "上下文压缩与长会话",
      sourceExplorationId: null,
      harnessIds: [claude.id],
      extraInstructions: null,
      promptSnapshot: "prompt",
    });
    const context = buildWritingContext(db, writing);

    expect(context.contextMd).toContain("OVERVIEW_UNIQUE");
    expect(context.contextMd).toContain("上下文压缩");
    expect(context.contextMd).toContain("Claude Code");
  });

  test("truncates the context to its cap", () => {
    const db = makeDb();
    const { claude } = seedCatalog(db);
    const writing = createWriting(db, {
      topic: "上下文压缩",
      sourceExplorationId: null,
      harnessIds: [claude.id],
      extraInstructions: "x".repeat(2_000),
      promptSnapshot: "prompt",
    });

    const context = buildWritingContext(db, writing);
    expect(context.contextMd.length).toBeLessThanOrEqual(40_020);
  });
});

describe("resolveWritingScope", () => {
  test("rejects missing or unfinished source explorations", () => {
    const db = makeDb();
    const { claude } = seedCatalog(db);
    const running = createExploration(db, {
      proposition: "未完成的探索",
      harnessIds: [claude.id],
      keywords: [],
      matchedFeatures: [],
    });

    expect(() =>
      resolveWritingScope(db, {
        topic: "主题",
        sourceExplorationId: 999,
        harnessIds: [],
      }),
    ).toThrow(SourceExplorationUnavailableError);
    expect(() =>
      resolveWritingScope(db, {
        topic: "主题",
        sourceExplorationId: running.id,
        harnessIds: [],
      }),
    ).toThrow(SourceExplorationUnavailableError);
  });

  test("uses the exploration scope and excludes Orca harnesses", () => {
    const db = makeDb();
    const { claude, other, orca, feature } = seedCatalog(db);
    const exploration = createExploration(db, {
      proposition: "上下文压缩如何实现",
      harnessIds: [claude.id, orca.id],
      keywords: [],
      matchedFeatures: [{ id: feature.id, key: feature.key, name: feature.name }],
    });
    finishExploration(db, exploration.id, {
      status: "success",
      reportMd: "REPORT",
    });

    const scope = resolveWritingScope(db, {
      topic: "",
      sourceExplorationId: exploration.id,
      harnessIds: [other.id],
    });

    expect(scope.topic).toBe("上下文压缩如何实现");
    expect(scope.harnessIds).toEqual([claude.id]);
  });
});
