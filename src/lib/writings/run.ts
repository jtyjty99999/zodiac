import type { Db } from "../db/client";
import {
  createWritingEdit,
  createWriting as createWritingRow,
  failStaleWritingEdits,
  failStaleWritings,
  findRunningWriting,
  findRunningWritingEdit,
  finishWriting,
  finishWritingEdit,
  getWriting,
  getWritingEdit,
  listWritingEdits,
  pruneWritingEdits,
} from "../db/repositories/writings";
import type { Writing, WritingEdit } from "../types";
import { cleanErrorMessage } from "../utils/errors";
import {
  resolveWritingScope,
  SourceExplorationUnavailableError,
  WritingScopeError,
} from "./context";
import { type GenerateWritingDeps, generateWriting, generateWritingEdit } from "./generate";
import { getWritingPrompt } from "./promptSetting";

export class WritingBusyError extends Error {
  constructor() {
    super("已有写作任务正在进行，请等待它完成后再提交");
    this.name = "WritingBusyError";
  }
}

export class WritingEditBusyError extends Error {
  constructor() {
    super("这篇文章已有 AI 编辑正在进行，请等待它完成");
    this.name = "WritingEditBusyError";
  }
}

export class WritingNotFoundError extends Error {
  constructor() {
    super("文章不存在");
    this.name = "WritingNotFoundError";
  }
}

export class WritingNotReadyError extends Error {
  constructor(message = "文章尚未生成完成，暂时不能编辑") {
    super(message);
    this.name = "WritingNotReadyError";
  }
}

const globalStore = globalThis as typeof globalThis & {
  __zodiacActiveWritings?: Set<number>;
  __zodiacActiveWritingEdits?: Set<number>;
};
if (!globalStore.__zodiacActiveWritings) {
  globalStore.__zodiacActiveWritings = new Set<number>();
}
if (!globalStore.__zodiacActiveWritingEdits) {
  globalStore.__zodiacActiveWritingEdits = new Set<number>();
}
const activeWritings = globalStore.__zodiacActiveWritings;
const activeWritingEdits = globalStore.__zodiacActiveWritingEdits;

export function activeWritingIds(): number[] {
  return [...activeWritings];
}

export function activeWritingEditIds(): number[] {
  return [...activeWritingEdits];
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

export interface BeginWritingInput {
  topic: string;
  sourceExplorationId: number | null;
  harnessIds: number[];
  extraInstructions: string | null;
}

/**
 * Reserves one writing row synchronously. The caller returns its id to the
 * client and executes `runWriting` in the background.
 */
export function beginWriting(db: Db, input: BeginWritingInput): Writing {
  const scope = resolveWritingScope(db, input);

  const running = findRunningWriting(db);
  if (running && !activeWritings.has(running.id)) {
    finishWriting(db, running.id, {
      status: "failed",
      error: "Aborted: the writing process exited",
    });
  }
  failStaleWritings(db, [...activeWritings]);
  if (activeWritings.size > 0 || findRunningWriting(db)) throw new WritingBusyError();

  let writing: Writing;
  try {
    writing = createWritingRow(db, {
      topic: scope.topic,
      sourceExplorationId: input.sourceExplorationId,
      harnessIds: scope.harnessIds,
      extraInstructions: input.extraInstructions,
      promptSnapshot: getWritingPrompt(db),
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new WritingBusyError();
    throw error;
  }
  activeWritings.add(writing.id);
  return writing;
}

/** Executes a reserved writing. Never throws; failures are recorded on the row. */
export async function runWriting(
  db: Db,
  id: number,
  deps: GenerateWritingDeps = {},
): Promise<void> {
  const writing = getWriting(db, id);
  if (writing?.status !== "running") {
    activeWritings.delete(id);
    return;
  }

  try {
    const draft = await generateWriting(db, writing, deps);
    finishWriting(db, id, { status: "success", ...draft });
  } catch (error) {
    finishWriting(db, id, { status: "failed", error: cleanErrorMessage(error) });
  } finally {
    activeWritings.delete(id);
  }
}

export interface BeginWritingEditInput {
  writingId: number;
  instruction: string;
}

export function beginWritingEdit(db: Db, input: BeginWritingEditInput): WritingEdit {
  const writing = getWriting(db, input.writingId);
  if (!writing) throw new WritingNotFoundError();
  if (writing.status !== "success" || !writing.contentMd) throw new WritingNotReadyError();

  const running = findRunningWritingEdit(db, writing.id);
  if (running && !activeWritingEdits.has(running.id)) {
    finishWritingEdit(db, running.id, {
      status: "failed",
      error: "Aborted: the writing edit process exited",
    });
  }
  failStaleWritingEdits(db, [...activeWritingEdits]);
  if (findRunningWritingEdit(db, writing.id)) throw new WritingEditBusyError();

  let edit: WritingEdit;
  try {
    edit = createWritingEdit(db, writing.id, input.instruction);
  } catch (error) {
    if (isUniqueViolation(error)) throw new WritingEditBusyError();
    throw error;
  }
  activeWritingEdits.add(edit.id);
  return edit;
}

interface HistoryEntry {
  instruction: string;
  summary: string;
}

function recentHistory(db: Db, writingId: number, excludeEditId: number): HistoryEntry[] {
  return listWritingEdits(db, writingId)
    .filter((edit) => edit.id !== excludeEditId && edit.status === "success" && edit.summary)
    .slice(0, 10)
    .reverse()
    .map((edit) => ({ instruction: edit.instruction, summary: edit.summary ?? "" }));
}

/** Executes a reserved AI edit. Never throws; failures are recorded on the row. */
export async function runWritingEdit(
  db: Db,
  editId: number,
  deps: GenerateWritingDeps = {},
): Promise<void> {
  const edit = getWritingEdit(db, editId);
  if (edit?.status !== "running") {
    activeWritingEdits.delete(editId);
    return;
  }

  try {
    const writing = getWriting(db, edit.writingId);
    if (writing?.status !== "success" || !writing.contentMd) {
      finishWritingEdit(db, editId, { status: "failed", error: "文章已不可编辑" });
      return;
    }
    const { draft, summary } = await generateWritingEdit(db, writing, edit.instruction, {
      ...deps,
      history: recentHistory(db, writing.id, editId),
    });
    finishWritingEdit(db, editId, { status: "success", result: draft, summary });
    pruneWritingEdits(db, writing.id);
  } catch (error) {
    finishWritingEdit(db, editId, { status: "failed", error: cleanErrorMessage(error) });
  } finally {
    activeWritingEdits.delete(editId);
  }
}

export { SourceExplorationUnavailableError, WritingScopeError };
