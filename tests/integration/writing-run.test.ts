import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createHarness } from "@/lib/db/repositories/harnesses";
import {
  createWriting,
  findRunningWriting,
  getWriting,
  getWritingEdit,
  listWritingEdits,
} from "@/lib/db/repositories/writings";
import {
  activeWritingEditIds,
  activeWritingIds,
  beginWriting,
  beginWritingEdit,
  runWriting,
  runWritingEdit,
  WritingBusyError,
  WritingEditBusyError,
  WritingNotReadyError,
} from "@/lib/writings/run";
import { makeDb } from "./helpers";

const BODY = `# 题目\n\n${"这是一段用于测试的正文，长度足够通过归一化检查。".repeat(24)}`;

const ANSWER = {
  title: "生成标题",
  dek: "生成导语",
  contentMd: BODY,
  social: { summary: "摘要", thread: ["1/n", "2/n", "3/n"] },
  sources: [{ title: "Docs", url: "https://example.com/docs" }],
};

function seedHarness(db: ReturnType<typeof makeDb>) {
  return createHarness(db, {
    slug: "claude-code",
    name: "Claude Code",
    repoUrl: "https://github.com/anthropics/claude-code",
  }).harness;
}

async function settle(db: ReturnType<typeof makeDb>) {
  for (const id of activeWritingIds()) {
    await runWriting(db, id, {
      command: "claude",
      runEngine: async () => {
        throw new Error("settle");
      },
    });
  }
  for (const id of activeWritingEditIds()) {
    await runWritingEdit(db, id, {
      command: "claude",
      runEngine: async () => {
        throw new Error("settle");
      },
    });
  }
}

beforeEach(() => {
  delete process.env.ZODIAC_LOCAL_CLAUDE;
  delete process.env.ZODIAC_LOCAL_ENGINE;
});

afterEach(async () => {
  await settle(makeDb());
  delete process.env.ZODIAC_LOCAL_CLAUDE;
  delete process.env.ZODIAC_LOCAL_ENGINE;
});

describe("beginWriting", () => {
  test("reserves the single writing slot and rejects a second reservation", async () => {
    const db = makeDb();
    const harness = seedHarness(db);

    const writing = beginWriting(db, {
      topic: "上下文压缩怎么用",
      sourceExplorationId: null,
      harnessIds: [harness.id],
      extraInstructions: null,
    });
    expect(writing).toMatchObject({ status: "running", harnessIds: [harness.id] });
    expect(writing.promptSnapshot.length).toBeGreaterThan(50);
    expect(activeWritingIds()).toContain(writing.id);

    expect(() =>
      beginWriting(db, {
        topic: "另一个主题",
        sourceExplorationId: null,
        harnessIds: [harness.id],
        extraInstructions: null,
      }),
    ).toThrow(WritingBusyError);

    await runWriting(db, writing.id, {
      command: "claude",
      runEngine: async () => ANSWER,
    });
  });

  test("treats a running row left by a dead process as an orphan", async () => {
    const db = makeDb();
    const harness = seedHarness(db);
    const foreign = createWriting(db, {
      topic: "上次进程留下的任务",
      sourceExplorationId: null,
      harnessIds: [harness.id],
      extraInstructions: null,
      promptSnapshot: "p",
    });

    const writing = beginWriting(db, {
      topic: "上下文压缩怎么用",
      sourceExplorationId: null,
      harnessIds: [harness.id],
      extraInstructions: null,
    });
    expect(writing.id).not.toBe(foreign.id);
    expect(getWriting(db, foreign.id)).toMatchObject({ status: "failed" });

    await runWriting(db, writing.id, {
      command: "claude",
      runEngine: async () => ANSWER,
    });
  });
});

describe("runWriting", () => {
  test("stores a successful draft and clears the active slot", async () => {
    const db = makeDb();
    const harness = seedHarness(db);
    const writing = beginWriting(db, {
      topic: "上下文压缩怎么用",
      sourceExplorationId: null,
      harnessIds: [harness.id],
      extraInstructions: null,
    });

    await runWriting(db, writing.id, {
      command: "claude",
      runEngine: vi.fn(async () => ANSWER),
    });

    expect(getWriting(db, writing.id)).toMatchObject({
      status: "success",
      title: "生成标题",
      social: { summary: "摘要" },
    });
    expect(activeWritingIds()).not.toContain(writing.id);
    expect(findRunningWriting(db)).toBeNull();
  });

  test("records a failure and clears the active slot", async () => {
    const db = makeDb();
    const harness = seedHarness(db);
    const writing = beginWriting(db, {
      topic: "上下文压缩怎么用",
      sourceExplorationId: null,
      harnessIds: [harness.id],
      extraInstructions: null,
    });

    await runWriting(db, writing.id, {
      command: "claude",
      runEngine: async () => {
        throw new Error("CLI 超时");
      },
    });

    expect(getWriting(db, writing.id)).toMatchObject({ status: "failed", error: "CLI 超时" });
    expect(activeWritingIds()).not.toContain(writing.id);
  });

  test("does nothing when the row is no longer running", async () => {
    const db = makeDb();
    const harness = seedHarness(db);
    const writing = createWriting(db, {
      topic: "已完成",
      sourceExplorationId: null,
      harnessIds: [harness.id],
      extraInstructions: null,
      promptSnapshot: "p",
    });
    db.prepare("UPDATE writings SET status = 'success' WHERE id = ?").run(writing.id);
    const runEngine = vi.fn(async () => ANSWER);

    await runWriting(db, writing.id, { command: "claude", runEngine });

    expect(runEngine).not.toHaveBeenCalled();
  });
});

describe("writing edits", () => {
  function successfulWriting(db: ReturnType<typeof makeDb>) {
    const harness = seedHarness(db);
    const writing = createWriting(db, {
      topic: "上下文压缩怎么用",
      sourceExplorationId: null,
      harnessIds: [harness.id],
      extraInstructions: null,
      promptSnapshot: "STYLE",
    });
    db.prepare(
      `UPDATE writings SET status = 'success', title = '标题', dek = '导语',
         content_md = ?, social_json = '{"summary":"s","thread":[]}', updated_at = 'x'
       WHERE id = ?`,
    ).run(BODY, writing.id);
    return writing;
  }

  test("reserves one edit per writing and completes it with summary and result", async () => {
    const db = makeDb();
    const writing = successfulWriting(db);

    const edit = beginWritingEdit(db, { writingId: writing.id, instruction: "加一个场景" });
    expect(edit.status).toBe("running");
    expect(activeWritingEditIds()).toContain(edit.id);
    expect(() => beginWritingEdit(db, { writingId: writing.id, instruction: "再加一段" })).toThrow(
      WritingEditBusyError,
    );

    await runWritingEdit(db, edit.id, {
      command: "claude",
      runEngine: async () => ({ ...ANSWER, summary: "补了场景" }),
    });

    expect(getWritingEdit(db, edit.id)).toMatchObject({
      status: "success",
      summary: "补了场景",
      result: expect.objectContaining({ title: "生成标题" }),
    });
    expect(activeWritingEditIds()).not.toContain(edit.id);
    expect(listWritingEdits(db, writing.id)[0]).toMatchObject({ id: edit.id, summary: "补了场景" });
  });

  test("includes earlier successful edits in the prompt history", async () => {
    const db = makeDb();
    const writing = successfulWriting(db);
    const first = beginWritingEdit(db, { writingId: writing.id, instruction: "改标题" });
    await runWritingEdit(db, first.id, {
      command: "claude",
      runEngine: async () => ({ ...ANSWER, summary: "换了标题" }),
    });

    let prompt = "";
    const second = beginWritingEdit(db, { writingId: writing.id, instruction: "补场景" });
    await runWritingEdit(db, second.id, {
      command: "claude",
      runEngine: async (_engine, _command, runOptions) => {
        prompt = runOptions.prompt;
        return { ...ANSWER, summary: "补了场景" };
      },
    });

    expect(prompt).toContain("改标题");
    expect(prompt).toContain("换了标题");
    expect(prompt).toContain("补场景");
  });

  test("records failures and rejects edits on unfinished articles", async () => {
    const db = makeDb();
    const writing = successfulWriting(db);
    const edit = beginWritingEdit(db, { writingId: writing.id, instruction: "改一下" });
    await runWritingEdit(db, edit.id, {
      command: "claude",
      runEngine: async () => {
        throw new Error("模型失败");
      },
    });
    expect(getWritingEdit(db, edit.id)).toMatchObject({ status: "failed", error: "模型失败" });
    expect(activeWritingEditIds()).not.toContain(edit.id);

    const harness = seedHarness(db);
    const running = createWriting(db, {
      topic: "生成中",
      sourceExplorationId: null,
      harnessIds: [harness.id],
      extraInstructions: null,
      promptSnapshot: "p",
    });
    expect(() => beginWritingEdit(db, { writingId: running.id, instruction: "改一下" })).toThrow(
      WritingNotReadyError,
    );
  });
});
