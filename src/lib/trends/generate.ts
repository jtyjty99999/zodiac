import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Db } from "../db/client";
import { listHarnesses } from "../db/repositories/harnesses";
import {
  type ExplorationEngineSettings,
  getExplorationEngineSettings,
  isLocalEngineEnabled,
} from "../explore/engineSettings";
import { runLocalEngine as defaultRunLocalEngine, type runLocalEngine } from "../localEngine";
import type { Harness, TrendEngine, TrendItem, TrendWindowDays } from "../types";
import { type EnrichTrendItemsOptions, enrichTrendItems } from "./github";
import {
  buildTrendPrompt,
  buildTrendToday,
  normalizeTrendItems,
  TREND_ALLOWED_TOOLS,
  TREND_JSON_SCHEMA,
  TREND_SYSTEM_PROMPT,
  TREND_TIMEOUT_MS,
} from "./prompt";

export const TREND_ENGINE: TrendEngine = "claude-code";

export interface TrendScanInput {
  windowDays: TrendWindowDays;
  now?: Date;
}

export interface TrendScanOutcome {
  items: TrendItem[];
  engine: TrendEngine;
}

type RunLocalEngine = typeof runLocalEngine;

export interface GenerateTrendScanDeps extends Omit<EnrichTrendItemsOptions, "timeoutMs"> {
  engineSettings?: ExplorationEngineSettings;
  command?: string;
  /** Timeout for the CLI scan itself. */
  timeoutMs?: number;
  runEngine?: RunLocalEngine;
  tracked?: Harness[];
  githubTimeoutMs?: number;
}

/**
 * Runs one trend scan with the local Claude Code CLI (the only engine that can
 * search the web). The scan happens in an empty temp directory so the CLI has
 * nothing local to read, and the directory is always removed afterwards.
 */
export async function generateTrendScan(
  db: Db,
  input: TrendScanInput,
  deps: GenerateTrendScanDeps = {},
): Promise<TrendScanOutcome> {
  if (!isLocalEngineEnabled("claude-code")) {
    throw new Error("趋势雷达需要本地 Claude Code，且未被环境变量禁用");
  }

  const settings = deps.engineSettings ?? getExplorationEngineSettings(db);
  const command = deps.command ?? settings.command;
  const tracked = deps.tracked ?? listHarnesses(db);
  const prompt = buildTrendPrompt({
    windowDays: input.windowDays,
    today: buildTrendToday(input.now),
    tracked,
  });

  const runEngine = deps.runEngine ?? defaultRunLocalEngine;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "zodiac-trends-"));
  try {
    const answer = await runEngine("claude-code", command, {
      prompt,
      systemPrompt: TREND_SYSTEM_PROMPT,
      cwd: tempDir,
      timeoutMs: deps.timeoutMs ?? TREND_TIMEOUT_MS,
      jsonSchema: TREND_JSON_SCHEMA,
      allowedTools: TREND_ALLOWED_TOOLS,
    });
    const items = normalizeTrendItems(answer);
    const token = deps.token === undefined ? process.env.GITHUB_TOKEN : deps.token;
    const enriched = await enrichTrendItems(items, {
      token,
      fetchImpl: deps.fetchImpl,
      timeoutMs: deps.githubTimeoutMs,
    });
    return { items: enriched, engine: TREND_ENGINE };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
