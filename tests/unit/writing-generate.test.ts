import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createWriting } from "@/lib/db/repositories/writings";
import type { Writing } from "@/lib/types";
import {
  buildWritingEditPrompt,
  generateWriting,
  generateWritingEdit,
} from "@/lib/writings/generate";
import {
  WRITING_ALLOWED_TOOLS,
  WRITING_JSON_SCHEMA,
  WRITING_TIMEOUT_MS,
} from "@/lib/writings/prompt";
import { makeDb } from "../integration/helpers";

const CONTENT = `# 一篇文章\n\n${"这是用于测试的正文内容，足够长以通过归一化检查。".repeat(20)}`;

const ANSWER = {
  title: "AI 生成标题",
  dek: "AI 导语",
  contentMd: CONTENT,
  social: { summary: "摘要", thread: ["1/n", "2/n", "3/n"] },
  sources: [{ title: "Docs", url: "https://example.com/docs" }],
};

function makeWriting(db: ReturnType<typeof makeDb>): Writing {
  return createWriting(db, {
    topic: "上下文压缩怎么用",
    sourceExplorationId: null,
    harnessIds: [],
    extraInstructions: "多讲场景",
    promptSnapshot: "STYLE_SNAPSHOT",
  });
}

function options(overrides: Partial<Writing> = {}): Writing {
  return {
    ...({
      id: 1,
      status: "running",
      topic: "上下文压缩怎么用",
      sourceExplorationId: null,
      harnessIds: [],
      extraInstructions: "多讲场景",
      promptSnapshot: "STYLE_SNAPSHOT",
      engine: "claude-code",
      title: null,
      dek: null,
      contentMd: null,
      social: null,
      sources: [],
      error: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      finishedAt: null,
    } as Writing),
    ...overrides,
  };
}

beforeEach(() => {
  delete process.env.ZODIAC_LOCAL_CLAUDE;
  delete process.env.ZODIAC_LOCAL_ENGINE;
});

afterEach(() => {
  delete process.env.ZODIAC_LOCAL_CLAUDE;
  delete process.env.ZODIAC_LOCAL_ENGINE;
});

describe("generateWriting", () => {
  test("runs the fixed local Claude engine with the writing snapshot and tools", async () => {
    const db = makeDb();
    const writing = makeWriting(db);
    let captured: unknown;
    const runEngine = vi.fn(async (engine: string, command: string, runOptions: unknown) => {
      captured = { engine, command, runOptions };
      return ANSWER;
    });

    const draft = await generateWriting(db, writing, {
      command: "claude",
      runEngine: runEngine as never,
    });

    expect(draft.title).toBe("AI 生成标题");
    expect(runEngine).toHaveBeenCalledTimes(1);
    const call = captured as {
      engine: string;
      command: string;
      runOptions: {
        prompt: string;
        systemPrompt: string;
        cwd: string;
        timeoutMs: number;
        jsonSchema: unknown;
        allowedTools: string;
      };
    };
    expect(call.engine).toBe("claude-code");
    expect(call.command).toBe("claude");
    expect(call.runOptions.timeoutMs).toBe(WRITING_TIMEOUT_MS);
    expect(call.runOptions.allowedTools).toBe(WRITING_ALLOWED_TOOLS);
    expect(call.runOptions.jsonSchema).toBe(WRITING_JSON_SCHEMA);
    expect(call.runOptions.systemPrompt).toContain("STYLE_SNAPSHOT");
    expect(call.runOptions.systemPrompt).toContain("禁止编造");
    expect(call.runOptions.prompt).toContain("上下文压缩怎么用");
    expect(call.runOptions.prompt).toContain("多讲场景");
    expect(call.runOptions.prompt).toContain("WebSearch");
    expect(fs.existsSync(call.runOptions.cwd)).toBe(false);
  });

  test("cleans up the temp directory when the engine fails", async () => {
    const db = makeDb();
    let cwd = "";
    const runEngine = vi.fn(
      async (_engine: string, _command: string, runOptions: { cwd: string }) => {
        cwd = runOptions.cwd;
        throw new Error("boom");
      },
    );

    await expect(
      generateWriting(db, makeWriting(db), { command: "claude", runEngine: runEngine as never }),
    ).rejects.toThrow("boom");
    expect(fs.existsSync(cwd)).toBe(false);
  });

  test("refuses short or malformed model output", async () => {
    const db = makeDb();
    const runEngine = vi.fn(async () => ({ title: "x", contentMd: "太短" }));
    await expect(
      generateWriting(db, makeWriting(db), { command: "claude", runEngine: runEngine as never }),
    ).rejects.toThrow("正文");
  });

  test("reports a readable error when local Claude is disabled", async () => {
    process.env.ZODIAC_LOCAL_CLAUDE = "off";
    const runEngine = vi.fn(async () => ANSWER);
    const db = makeDb();
    await expect(
      generateWriting(db, makeWriting(db), {
        command: "claude",
        runEngine: runEngine as never,
      }),
    ).rejects.toThrow("本地 Claude Code");
    expect(runEngine).not.toHaveBeenCalled();
  });
});

describe("generateWritingEdit", () => {
  test("sends the current draft, history and instruction", async () => {
    const db = makeDb();
    const writing = options({
      status: "success",
      title: "原标题",
      dek: "原导语",
      contentMd: "CURRENT_BODY",
      social: { summary: "原摘要", thread: ["原 1", "原 2", "原 3"] },
    });
    let prompt = "";
    const runEngine = vi.fn(
      async (_engine: string, _command: string, runOptions: { prompt: string }) => {
        prompt = runOptions.prompt;
        return { ...ANSWER, summary: "补了一个场景" };
      },
    );

    const result = await generateWritingEdit(db, writing, "补充一个真实场景", {
      command: "claude",
      history: [{ instruction: "改标题", summary: "换了标题" }],
      runEngine: runEngine as never,
    });

    expect(result.summary).toBe("补了一个场景");
    expect(result.draft.title).toBe("AI 生成标题");
    expect(prompt).toContain("CURRENT_BODY");
    expect(prompt).toContain("补充一个真实场景");
    expect(prompt).toContain("改标题");
    expect(prompt).toContain("换了标题");
  });

  test("builds the edit prompt with the full current article", () => {
    const prompt = buildWritingEditPrompt(
      options({
        title: "标题",
        dek: "导语",
        contentMd: "BODY",
        social: { summary: "S", thread: ["1"] },
        sources: [{ title: "Docs", url: "https://example.com" }],
      }),
      "加一张图",
      [],
    );
    expect(prompt).toContain("BODY");
    expect(prompt).toContain("加一张图");
    expect(prompt).toContain("https://example.com");
    expect(prompt).toContain("（无）");
  });
});
