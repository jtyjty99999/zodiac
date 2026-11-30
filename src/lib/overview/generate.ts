import { z } from "zod";
import { type AiConfig, getAiConfig } from "../analysis/anthropic";
import { requestClaudeJson } from "../analysis/claudeJson";
import type { Db } from "../db/client";
import {
  type ExplorationEngineSettings,
  getExplorationEngineSettings,
  LOCAL_ENGINE_LABELS,
  type LocalEngineKind,
  localEngineSelection,
} from "../explore/engineSettings";
import { type HarnessSource, resolveHarnessSource } from "../explore/evidence";
import { readBlob, searchMirror } from "../git/search";
import {
  createSnapshot,
  createSnapshotRoot,
  removeSnapshot,
  removeSnapshotRoot,
} from "../git/snapshot";
import { runLocalEngine } from "../localEngine";
import type { FeatureAuditEngine, Harness } from "../types";
import { cleanErrorMessage } from "../utils/errors";
import { buildHarnessDigest } from "./context";
import { linkifyCitations } from "./links";
import {
  buildOverviewPrompt,
  MAX_OVERVIEW_CITATIONS,
  normalizeOverview,
  OVERVIEW_JSON_SCHEMA,
  OVERVIEW_SYSTEM_PROMPT,
  OVERVIEW_TIMEOUT_MS,
} from "./prompt";

export const OVERVIEW_API_TIMEOUT_MS = 60_000;
const OVERVIEW_API_MAX_TOKENS = 2_000;
const MAX_ERROR_CHARS = 500;
const ALLOWED_TOOLS = "Read,Grep,Glob";
const MAX_SNAPSHOT_NAME = 60;

/**
 * High-signal English keywords for the API engine, which cannot read files.
 * `extractKeywords` is not reused here: the feature catalog is Chinese, so its
 * terms would not match English source code.
 */
export const OVERVIEW_EVIDENCE_KEYWORDS = [
  "tool",
  "permission",
  "sandbox",
  "compact",
  "session",
  "provider",
  "mcp",
  "subagent",
] as const;

export interface HarnessOverviewOutcome {
  /** Final Markdown with verified GitHub links. */
  markdown: string;
  /** Verified `path:line` citations, one per entry. */
  evidence: string[];
  rev: string;
  engine: FeatureAuditEngine;
}

export interface HarnessOverviewOptions {
  config?: AiConfig;
  engineSettings?: ExplorationEngineSettings;
  timeoutMs?: number;
}

interface GeneratedOverview {
  markdown: string;
  evidence: string[];
  rev: string;
  engine: FeatureAuditEngine;
}

function snapshotName(slug: string): string {
  const safe = slug.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, MAX_SNAPSHOT_NAME);
  return safe || "harness";
}

async function linkify(
  overviewMd: string,
  harness: Harness,
  source: HarnessSource,
  engine: FeatureAuditEngine,
): Promise<GeneratedOverview> {
  const result = await linkifyCitations(overviewMd, {
    repoUrl: harness.repoUrl,
    rev: source.rev,
    // linkifyCitations rejects unsafe paths and unlinkable revisions before
    // calling this, so a plain blob read is enough.
    read: (path) => readBlob(source.dir, source.rev, path),
    maxCitations: MAX_OVERVIEW_CITATIONS,
  });
  return { markdown: result.markdown, evidence: result.evidence, rev: source.rev, engine };
}

async function collectApiEvidence(source: HarnessSource): Promise<string> {
  try {
    const result = await searchMirror(source.dir, source.rev, [...OVERVIEW_EVIDENCE_KEYWORDS]);
    const files = result.files.slice(0, 8).map((file) => {
      const snippets = file.snippets
        .slice(0, 3)
        .map((snippet) => `  ${snippet.line}: ${snippet.text.slice(0, 240)}`)
        .join("\n");
      return `- ${file.path}（${file.total} 处命中）\n${snippets}`;
    });
    return files.length > 0 ? files.join("\n") : "未检索到关键词片段";
  } catch (error) {
    return `检索失败：${cleanErrorMessage(error, 200)}`;
  }
}

async function generateWithApi(
  db: Db,
  harness: Harness,
  source: HarnessSource,
  config: AiConfig,
): Promise<GeneratedOverview | null> {
  const evidenceText = await collectApiEvidence(source);
  const parsed = await requestClaudeJson({
    config,
    system: OVERVIEW_SYSTEM_PROMPT,
    user: buildOverviewPrompt({
      harness,
      digest: buildHarnessDigest(db, harness.id),
      rev: source.rev,
      evidenceText,
    }),
    schema: z.unknown(),
    maxTokens: OVERVIEW_API_MAX_TOKENS,
    timeoutMs: OVERVIEW_API_TIMEOUT_MS,
  });
  if (parsed === null) return null;
  const { overviewMd } = normalizeOverview(parsed);
  return linkify(overviewMd, harness, source, "claude");
}

async function generateWithCli(
  db: Db,
  harness: Harness,
  source: HarnessSource,
  selection: { engine: LocalEngineKind; command: string },
  timeoutMs: number,
): Promise<GeneratedOverview> {
  const root = createSnapshotRoot();
  const name = snapshotName(harness.slug);
  let snapshotDir: string | null = null;

  try {
    snapshotDir = await createSnapshot(source.dir, source.rev, root, name);
    const parsed = await runLocalEngine(selection.engine, selection.command, {
      prompt: buildOverviewPrompt({
        harness,
        digest: buildHarnessDigest(db, harness.id),
        rev: source.rev,
        snapshotDir: name,
      }),
      systemPrompt: OVERVIEW_SYSTEM_PROMPT,
      cwd: root,
      timeoutMs,
      jsonSchema: OVERVIEW_JSON_SCHEMA,
      allowedTools: ALLOWED_TOOLS,
    });
    const { overviewMd } = normalizeOverview(parsed);
    return await linkify(overviewMd, harness, source, selection.engine);
  } finally {
    if (snapshotDir) {
      await removeSnapshot(source.dir, snapshotDir).catch(() => undefined);
    }
    await removeSnapshotRoot(root).catch(() => undefined);
  }
}

/**
 * Generates one harness's differentiation overview. API first (keyword
 * evidence), then the configured local engine reading a full snapshot. Throws
 * when neither engine could produce a result so the caller records a visible
 * failure; a failed attempt never touches a previous overview.
 */
export async function generateHarnessOverview(
  db: Db,
  harness: Harness,
  options: HarnessOverviewOptions = {},
): Promise<HarnessOverviewOutcome> {
  const resolved = await resolveHarnessSource(harness);
  if (!resolved.ok) {
    throw new Error(resolved.entry.note ?? "本地镜像尚未同步，请先在 Harness 管理页同步");
  }
  const source = resolved.source;

  const config = options.config ?? getAiConfig(db);
  if (config.enabled && config.hasKey) {
    try {
      const result = await generateWithApi(db, harness, source, config);
      if (result) return result;
    } catch (error) {
      console.warn(
        "[zodiac] API harness overview failed, falling back to a local engine:",
        cleanErrorMessage(error, MAX_ERROR_CHARS),
      );
    }
  }

  const engineSettings = options.engineSettings ?? getExplorationEngineSettings(db);
  const selection = localEngineSelection(engineSettings);
  const label = LOCAL_ENGINE_LABELS[selection.engine];
  try {
    return await generateWithCli(
      db,
      harness,
      source,
      selection,
      options.timeoutMs ?? OVERVIEW_TIMEOUT_MS,
    );
  } catch (error) {
    console.warn(
      `[zodiac] ${selection.engine} harness overview failed:`,
      cleanErrorMessage(error, MAX_ERROR_CHARS),
    );
    throw new Error(`${label} 生成概览失败：${cleanErrorMessage(error, 300)}`);
  }
}
