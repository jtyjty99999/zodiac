import type {
  Writing,
  WritingDraft,
  WritingEdit,
  WritingEditStatus,
  WritingEngine,
  WritingSocial,
  WritingSource,
  WritingStatus,
  WritingSummary,
} from "../../types";
import { nowIso } from "../../utils/time";
import { type Db, getDb } from "../client";

export const WRITING_STALE_MINUTES = 15;
export const WRITING_HISTORY_LIMIT = 30;
export const WRITING_EDIT_HISTORY_LIMIT = 30;

interface WritingRow {
  id: number;
  status: WritingStatus;
  topic: string;
  source_exploration_id: number | null;
  harness_ids: string;
  extra_instructions: string | null;
  prompt_snapshot: string;
  engine: WritingEngine;
  title: string | null;
  dek: string | null;
  content_md: string | null;
  social_json: string | null;
  sources_json: string;
  error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

interface WritingEditRow {
  id: number;
  writing_id: number;
  status: WritingEditStatus;
  instruction: string;
  summary: string | null;
  result_json: string | null;
  engine: WritingEngine;
  error: string | null;
  applied_at: string | null;
  created_at: string;
  finished_at: string | null;
}

const LIST_COLUMNS =
  "id, status, topic, source_exploration_id, harness_ids, NULL AS extra_instructions, '' AS prompt_snapshot, engine, title, dek, NULL AS content_md, NULL AS social_json, '[]' AS sources_json, error, created_at, updated_at, finished_at";

function parseNumberArray(raw: string): number[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((item): item is number => Number.isSafeInteger(item) && item > 0)
      : [];
  } catch {
    return [];
  }
}

function parseSources(raw: string): WritingSource[] {
  try {
    return parseDraftSources(JSON.parse(raw));
  } catch {
    return [];
  }
}

function parseDraftSources(value: unknown): WritingSource[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Record<string, unknown>;
    if (typeof entry.url !== "string" || typeof entry.title !== "string") return [];
    return [{ title: entry.title, url: entry.url }];
  });
}

function parseDraft(raw: string | null): WritingDraft | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const entry = value as Record<string, unknown>;
    const social = entry.social;
    if (
      typeof entry.title !== "string" ||
      typeof entry.dek !== "string" ||
      typeof entry.contentMd !== "string" ||
      !social ||
      typeof social !== "object"
    ) {
      return null;
    }
    const socialEntry = social as Record<string, unknown>;
    if (typeof socialEntry.summary !== "string") return null;
    return {
      title: entry.title,
      dek: entry.dek,
      contentMd: entry.contentMd,
      social: {
        summary: socialEntry.summary,
        thread: Array.isArray(socialEntry.thread)
          ? socialEntry.thread.filter((item): item is string => typeof item === "string")
          : [],
      },
      sources: parseDraftSources(entry.sources),
    };
  } catch {
    return null;
  }
}

function parseSocial(raw: string | null): WritingSocial | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const entry = value as Record<string, unknown>;
    if (typeof entry.summary !== "string") return null;
    return {
      summary: entry.summary,
      thread: Array.isArray(entry.thread)
        ? entry.thread.filter((item): item is string => typeof item === "string")
        : [],
    };
  } catch {
    return null;
  }
}

function mapWriting(row: WritingRow): Writing {
  return {
    id: row.id,
    status: row.status,
    topic: row.topic,
    sourceExplorationId: row.source_exploration_id,
    harnessIds: parseNumberArray(row.harness_ids),
    extraInstructions: row.extra_instructions,
    promptSnapshot: row.prompt_snapshot,
    engine: row.engine,
    title: row.title,
    dek: row.dek,
    contentMd: row.content_md,
    social: parseSocial(row.social_json),
    sources: parseSources(row.sources_json),
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

function mapSummary(row: WritingRow): WritingSummary {
  return {
    id: row.id,
    status: row.status,
    topic: row.topic,
    sourceExplorationId: row.source_exploration_id,
    harnessIds: parseNumberArray(row.harness_ids),
    engine: row.engine,
    title: row.title,
    dek: row.dek,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

function mapEdit(row: WritingEditRow, includeResult: boolean): WritingEdit {
  return {
    id: row.id,
    writingId: row.writing_id,
    status: row.status,
    instruction: row.instruction,
    summary: row.summary,
    result: includeResult ? parseDraft(row.result_json) : null,
    engine: row.engine,
    error: row.error,
    appliedAt: row.applied_at,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export interface CreateWritingInput {
  topic: string;
  sourceExplorationId: number | null;
  harnessIds: number[];
  extraInstructions: string | null;
  promptSnapshot: string;
}

export function createWriting(db: Db = getDb(), input: CreateWritingInput): Writing {
  const now = nowIso();
  const result = db
    .prepare(
      `INSERT INTO writings
         (status, topic, source_exploration_id, harness_ids, extra_instructions,
          prompt_snapshot, engine, sources_json, created_at, updated_at)
       VALUES ('running', ?, ?, ?, ?, ?, 'claude-code', '[]', ?, ?)`,
    )
    .run(
      input.topic,
      input.sourceExplorationId,
      JSON.stringify(input.harnessIds),
      input.extraInstructions,
      input.promptSnapshot,
      now,
      now,
    );
  const row = db
    .prepare("SELECT * FROM writings WHERE id = ?")
    .get(Number(result.lastInsertRowid)) as WritingRow;
  return mapWriting(row);
}

export function getWriting(db: Db = getDb(), id: number): Writing | null {
  const row = db.prepare("SELECT * FROM writings WHERE id = ?").get(id) as WritingRow | undefined;
  return row ? mapWriting(row) : null;
}

/** Lists recent writings without the article body, social copy or sources. */
export function listWritings(db: Db = getDb(), limit = WRITING_HISTORY_LIMIT): WritingSummary[] {
  const rows = db
    .prepare(`SELECT ${LIST_COLUMNS} FROM writings ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(limit) as WritingRow[];
  return rows.map(mapSummary);
}

export function findRunningWriting(db: Db = getDb()): Writing | null {
  const row = db
    .prepare("SELECT * FROM writings WHERE status = 'running' ORDER BY id DESC LIMIT 1")
    .get() as WritingRow | undefined;
  return row ? mapWriting(row) : null;
}

export type FinishWritingInput =
  | {
      status: "success";
      title: string;
      dek: string;
      contentMd: string;
      social: WritingSocial;
      sources: WritingSource[];
    }
  | { status: "failed"; error: string };

/** Writes the final article. A reclaimed (non-running) row is never overwritten. */
export function finishWriting(db: Db = getDb(), id: number, input: FinishWritingInput): boolean {
  const now = nowIso();
  if (input.status === "success") {
    const result = db
      .prepare(
        `UPDATE writings SET status = 'success', title = ?, dek = ?, content_md = ?,
           social_json = ?, sources_json = ?, error = NULL, finished_at = ?, updated_at = ?
         WHERE id = ? AND status = 'running'`,
      )
      .run(
        input.title,
        input.dek,
        input.contentMd,
        JSON.stringify(input.social),
        JSON.stringify(input.sources),
        now,
        now,
        id,
      );
    return result.changes > 0;
  }

  const result = db
    .prepare(
      `UPDATE writings SET status = 'failed', error = ?, finished_at = ?, updated_at = ?
       WHERE id = ? AND status = 'running'`,
    )
    .run(input.error.slice(0, 1_500), now, now, id);
  return result.changes > 0;
}

export interface WritingContentPatch {
  title: string;
  dek: string;
  contentMd: string;
  social: WritingSocial;
  sources?: WritingSource[];
}

export function updateWritingContent(
  db: Db = getDb(),
  id: number,
  patch: WritingContentPatch,
): boolean {
  const result = db
    .prepare(
      `UPDATE writings SET title = ?, dek = ?, content_md = ?, social_json = ?,
         sources_json = COALESCE(?, sources_json), updated_at = ?
       WHERE id = ? AND status = 'success'`,
    )
    .run(
      patch.title,
      patch.dek,
      patch.contentMd,
      JSON.stringify(patch.social),
      patch.sources ? JSON.stringify(patch.sources) : null,
      nowIso(),
      id,
    );
  return result.changes > 0;
}

export function deleteWriting(db: Db = getDb(), id: number): boolean {
  const result = db.prepare("DELETE FROM writings WHERE id = ? AND status != 'running'").run(id);
  return result.changes > 0;
}

/**
 * Marks running rows left behind by an exited process as failed. Rows still
 * executing in this process are excluded.
 */
export function failStaleWritings(
  db: Db = getDb(),
  activeIds: number[] = [],
  olderThanMinutes = WRITING_STALE_MINUTES,
): number {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const active = [...new Set(activeIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
  const exclusion = active.length > 0 ? ` AND id NOT IN (${active.map(() => "?").join(", ")})` : "";
  const result = db
    .prepare(
      `UPDATE writings SET status = 'failed', finished_at = ?, updated_at = ?,
         error = COALESCE(error, 'Aborted: stale running writing')
       WHERE status = 'running' AND created_at < ?${exclusion}`,
    )
    .run(nowIso(), nowIso(), cutoff, ...active);
  return result.changes;
}

export function createWritingEdit(
  db: Db = getDb(),
  writingId: number,
  instruction: string,
): WritingEdit {
  const result = db
    .prepare(
      `INSERT INTO writing_edits (writing_id, status, instruction, engine, created_at)
       VALUES (?, 'running', ?, 'claude-code', ?)`,
    )
    .run(writingId, instruction, nowIso());
  const row = db
    .prepare("SELECT * FROM writing_edits WHERE id = ?")
    .get(Number(result.lastInsertRowid)) as WritingEditRow;
  return mapEdit(row, true);
}

export function getWritingEdit(db: Db = getDb(), id: number): WritingEdit | null {
  const row = db.prepare("SELECT * FROM writing_edits WHERE id = ?").get(id) as
    | WritingEditRow
    | undefined;
  return row ? mapEdit(row, true) : null;
}

export function getWritingEditForWriting(
  db: Db = getDb(),
  writingId: number,
  editId: number,
): WritingEdit | null {
  const row = db
    .prepare("SELECT * FROM writing_edits WHERE id = ? AND writing_id = ?")
    .get(editId, writingId) as WritingEditRow | undefined;
  return row ? mapEdit(row, true) : null;
}

/** Lists a writing's edit conversation without the full proposed drafts. */
export function listWritingEdits(
  db: Db = getDb(),
  writingId: number,
  limit = WRITING_EDIT_HISTORY_LIMIT,
): WritingEdit[] {
  const rows = db
    .prepare(
      `SELECT id, writing_id, status, instruction, summary, NULL AS result_json, engine,
         error, applied_at, created_at, finished_at
       FROM writing_edits WHERE writing_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(writingId, limit) as WritingEditRow[];
  return rows.map((row) => mapEdit(row, false));
}

export function findRunningWritingEdit(db: Db = getDb(), writingId: number): WritingEdit | null {
  const row = db
    .prepare(
      "SELECT * FROM writing_edits WHERE writing_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1",
    )
    .get(writingId) as WritingEditRow | undefined;
  return row ? mapEdit(row, true) : null;
}

export type FinishWritingEditInput =
  | { status: "success"; result: WritingDraft; summary: string }
  | { status: "failed"; error: string };

export function finishWritingEdit(
  db: Db = getDb(),
  id: number,
  input: FinishWritingEditInput,
): boolean {
  if (input.status === "success") {
    const result = db
      .prepare(
        `UPDATE writing_edits SET status = 'success', result_json = ?, summary = ?,
           error = NULL, finished_at = ?
         WHERE id = ? AND status = 'running'`,
      )
      .run(JSON.stringify(input.result), input.summary.slice(0, 1_000), nowIso(), id);
    return result.changes > 0;
  }
  const result = db
    .prepare(
      `UPDATE writing_edits SET status = 'failed', error = ?, finished_at = ?
       WHERE id = ? AND status = 'running'`,
    )
    .run(input.error.slice(0, 1_500), nowIso(), id);
  return result.changes > 0;
}

/** Marks a successful turn as applied to the saved article. Idempotent. */
export function markWritingEditApplied(
  db: Db = getDb(),
  writingId: number,
  editId: number,
): boolean {
  const result = db
    .prepare(
      `UPDATE writing_edits SET applied_at = ?
       WHERE id = ? AND writing_id = ? AND status = 'success' AND applied_at IS NULL`,
    )
    .run(nowIso(), editId, writingId);
  return result.changes > 0;
}

export function failStaleWritingEdits(
  db: Db = getDb(),
  activeIds: number[] = [],
  olderThanMinutes = WRITING_STALE_MINUTES,
): number {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const active = [...new Set(activeIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
  const exclusion = active.length > 0 ? ` AND id NOT IN (${active.map(() => "?").join(", ")})` : "";
  const result = db
    .prepare(
      `UPDATE writing_edits SET status = 'failed', finished_at = ?,
         error = COALESCE(error, 'Aborted: the writing edit process exited')
       WHERE status = 'running' AND created_at < ?${exclusion}`,
    )
    .run(nowIso(), cutoff, ...active);
  return result.changes;
}

export function pruneWritingEdits(db: Db = getDb(), writingId: number, keep = 50): number {
  const result = db
    .prepare(
      `DELETE FROM writing_edits
       WHERE writing_id = ? AND status != 'running'
         AND id NOT IN (
           SELECT id FROM writing_edits WHERE writing_id = ?
           ORDER BY created_at DESC, id DESC LIMIT ?
         )`,
    )
    .run(writingId, writingId, keep);
  return result.changes;
}
