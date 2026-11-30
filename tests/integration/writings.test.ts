import { describe, expect, test } from "vitest";
import {
  createWriting,
  createWritingEdit,
  deleteWriting,
  failStaleWritings,
  findRunningWriting,
  findRunningWritingEdit,
  finishWriting,
  finishWritingEdit,
  getWriting,
  getWritingEdit,
  listWritingEdits,
  listWritings,
  markWritingEditApplied,
  updateWritingContent,
} from "@/lib/db/repositories/writings";
import type { WritingDraft } from "@/lib/types";
import { makeDb } from "./helpers";

function draft(overrides: Partial<WritingDraft> = {}): WritingDraft {
  return {
    title: "理解上下文压缩",
    dek: "从真实开发场景讲起。",
    contentMd: "# 理解上下文压缩\n\n这是一段足够长的正文，用于通过仓储层与归一化检查。".repeat(10),
    social: { summary: "一段摘要", thread: ["1/n 第一条", "2/n 第二条", "3/n 第三条"] },
    sources: [{ title: "Docs", url: "https://example.com/docs" }],
    ...overrides,
  };
}

function makeWriting(db: ReturnType<typeof makeDb>) {
  return createWriting(db, {
    topic: "上下文压缩怎么用",
    sourceExplorationId: null,
    harnessIds: [1, 2],
    extraInstructions: "多讲场景",
    promptSnapshot: "风格提示词",
  });
}

describe("writings repository", () => {
  test("creates a running writing and finishes it", () => {
    const db = makeDb();
    const writing = makeWriting(db);
    expect(writing).toMatchObject({
      status: "running",
      topic: "上下文压缩怎么用",
      harnessIds: [1, 2],
      extraInstructions: "多讲场景",
      promptSnapshot: "风格提示词",
      engine: "claude-code",
      sources: [],
      finishedAt: null,
    });
    expect(findRunningWriting(db)?.id).toBe(writing.id);

    expect(finishWriting(db, writing.id, { status: "success", ...draft() })).toBe(true);
    expect(getWriting(db, writing.id)).toMatchObject({
      status: "success",
      title: "理解上下文压缩",
      social: { summary: "一段摘要", thread: ["1/n 第一条", "2/n 第二条", "3/n 第三条"] },
      sources: [{ title: "Docs", url: "https://example.com/docs" }],
      error: null,
    });
    expect(findRunningWriting(db)).toBeNull();
  });

  test("records a failure and refuses to overwrite a reclaimed row", () => {
    const db = makeDb();
    const writing = makeWriting(db);
    expect(finishWriting(db, writing.id, { status: "failed", error: "CLI 超时" })).toBe(true);
    expect(finishWriting(db, writing.id, { status: "success", ...draft() })).toBe(false);
    expect(getWriting(db, writing.id)).toMatchObject({ status: "failed", error: "CLI 超时" });
  });

  test("lists history without loading article bodies or social copy", () => {
    const db = makeDb();
    const older = makeWriting(db);
    finishWriting(db, older.id, { status: "success", ...draft() });
    db.prepare("UPDATE writings SET created_at = ? WHERE id = ?").run(
      "2020-01-01T00:00:00.000Z",
      older.id,
    );
    const newer = makeWriting(db);
    finishWriting(db, newer.id, { status: "success", ...draft() });

    const list = listWritings(db);

    expect(list.map((entry) => entry.id)).toEqual([newer.id, older.id]);
    expect(list[0]).not.toHaveProperty("contentMd");
    expect(list[0]).not.toHaveProperty("social");
    expect(list[0]).not.toHaveProperty("sources");
  });

  test("updates article content only while successful", () => {
    const db = makeDb();
    const writing = makeWriting(db);
    expect(
      updateWritingContent(db, writing.id, {
        title: "T",
        dek: "D",
        contentMd: "x",
        social: { summary: "s", thread: [] },
      }),
    ).toBe(false);

    finishWriting(db, writing.id, { status: "success", ...draft() });
    expect(
      updateWritingContent(db, writing.id, {
        title: "新标题",
        dek: "新导语",
        contentMd: "新的正文",
        social: { summary: "新摘要", thread: ["只有一条"] },
        sources: [{ title: "新来源", url: "https://example.com/new" }],
      }),
    ).toBe(true);
    expect(getWriting(db, writing.id)).toMatchObject({
      title: "新标题",
      contentMd: "新的正文",
      social: { summary: "新摘要", thread: ["只有一条"] },
      sources: [{ title: "新来源", url: "https://example.com/new" }],
    });
  });

  test("deletes finished writings with their edit conversation", () => {
    const db = makeDb();
    const writing = makeWriting(db);
    expect(deleteWriting(db, writing.id)).toBe(false);

    finishWriting(db, writing.id, { status: "success", ...draft() });
    const edit = createWritingEdit(db, writing.id, "改一下标题");
    finishWritingEdit(db, edit.id, {
      status: "success",
      result: draft({ title: "新标题" }),
      summary: "改了标题",
    });

    expect(deleteWriting(db, writing.id)).toBe(true);
    expect(getWriting(db, writing.id)).toBeNull();
    expect(getWritingEdit(db, edit.id)).toBeNull();
  });

  test("reclaims stale running writings but keeps active ones", () => {
    const db = makeDb();
    const writing = makeWriting(db);
    db.prepare("UPDATE writings SET created_at = ? WHERE id = ?").run(
      "2020-01-01T00:00:00.000Z",
      writing.id,
    );

    expect(failStaleWritings(db, [writing.id])).toBe(0);
    expect(getWriting(db, writing.id)?.status).toBe("running");

    expect(failStaleWritings(db)).toBe(1);
    expect(getWriting(db, writing.id)).toMatchObject({
      status: "failed",
      error: "Aborted: stale running writing",
    });
  });

  test("enforces a single running writing and one running edit per article", () => {
    const db = makeDb();
    const writing = makeWriting(db);
    expect(() => makeWriting(db)).toThrow(/UNIQUE constraint failed/);

    finishWriting(db, writing.id, { status: "success", ...draft() });
    createWritingEdit(db, writing.id, "第一次修改");
    expect(() => createWritingEdit(db, writing.id, "第二次修改")).toThrow(
      /UNIQUE constraint failed/,
    );
  });

  test("records edits, lists them without results and applies idempotently", () => {
    const db = makeDb();
    const writing = makeWriting(db);
    finishWriting(db, writing.id, { status: "success", ...draft() });

    const edit = createWritingEdit(db, writing.id, "把开头换成场景");
    expect(findRunningWritingEdit(db, writing.id)?.id).toBe(edit.id);

    expect(
      finishWritingEdit(db, edit.id, {
        status: "success",
        result: draft({ title: "场景化标题" }),
        summary: "重写开头",
      }),
    ).toBe(true);

    const full = getWritingEdit(db, edit.id);
    expect(full?.result?.title).toBe("场景化标题");
    expect(full?.summary).toBe("重写开头");

    const list = listWritingEdits(db, writing.id);
    expect(list[0]).toMatchObject({ id: edit.id, status: "success" });
    expect(list[0].result).toBeNull();

    expect(markWritingEditApplied(db, writing.id, edit.id)).toBe(true);
    expect(markWritingEditApplied(db, writing.id, edit.id)).toBe(false);
    expect(getWritingEdit(db, edit.id)?.appliedAt).not.toBeNull();
  });
});
