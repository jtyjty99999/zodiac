import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Db } from "../db/client";
import {
  type ExplorationEngineSettings,
  getExplorationEngineSettings,
  isLocalEngineEnabled,
} from "../explore/engineSettings";
import { runLocalEngine as defaultRunLocalEngine, type runLocalEngine } from "../localEngine";
import type { Writing, WritingDraft } from "../types";
import { buildWritingContext } from "./context";
import {
  MAX_CONTENT_CHARS,
  normalizeWritingDraft,
  WRITING_ALLOWED_TOOLS,
  WRITING_EDIT_JSON_SCHEMA,
  WRITING_JSON_SCHEMA,
  WRITING_SYSTEM_PROMPT,
  WRITING_TIMEOUT_MS,
} from "./prompt";

export const WRITING_ENGINE = "claude-code" as const;

type RunLocalEngine = typeof runLocalEngine;

export interface WritingHistoryEntry {
  instruction: string;
  summary: string;
}

export interface GenerateWritingDeps {
  engineSettings?: ExplorationEngineSettings;
  command?: string;
  timeoutMs?: number;
  runEngine?: RunLocalEngine;
}

export interface GenerateWritingEditDeps extends GenerateWritingDeps {
  history?: WritingHistoryEntry[];
}

const CLIP_MARKER = "…（已截断）";

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}${CLIP_MARKER}` : trimmed;
}

export function buildWritingSystemPrompt(writing: Writing): string {
  return `${WRITING_SYSTEM_PROMPT}\n\n---\n\n${writing.promptSnapshot}`;
}

export function buildWritingPrompt(contextMd: string): string {
  return `请根据下面的材料写一篇技术科普文章，并输出 JSON。

${contextMd}

## 写作与检索要求
1. 先通读材料里的探索报告、功能对比与代码证据，再用 WebSearch 做 4–6 组补充检索：
   典型使用场景、真实用户反馈、官方文档与图片素材。优先官方文档、GitHub、可信技术媒体。
2. 只用你实际访问过的页面上的信息；图片 URL 必须来自这些页面，使用 https 公网地址。
3. 每个外部事实都要与 sources 对应；不确定的内容弱化表述或删除，不要编造。
4. 对比部分只使用材料中的 harness；实现概览只讲理解所需的关键机制。
5. 社交摘要与 Thread 用中文，Thread 3–8 条，每条控制在 500 字以内。
6. 输出一个 JSON 对象，字段为 title、dek、contentMd、social{summary,thread}、sources[{title,url}]。`;
}

export function buildWritingEditPrompt(
  writing: Writing,
  instruction: string,
  history: WritingHistoryEntry[],
): string {
  const draft = {
    title: writing.title ?? "",
    dek: writing.dek ?? "",
    contentMd: writing.contentMd ?? "",
    social: writing.social ?? { summary: "", thread: [] },
    sources: writing.sources,
  };
  const historyText =
    history.length > 0
      ? history
          .map(
            (entry, index) =>
              `第 ${index + 1} 轮：${entry.instruction}\n改动说明：${entry.summary}`,
          )
          .join("\n\n")
      : "（无）";

  return `你要根据用户要求修改一篇已经写好的技术科普文章，并返回修改后的完整草稿。

## 当前文章（JSON）
${clip(JSON.stringify(draft, null, 2), MAX_CONTENT_CHARS)}

## 之前的修改对话
${clip(historyText, 4_000)}

## 本次修改要求
${instruction}

## 修改规则
1. 只改用户要求涉及的部分，保留其余内容与结构；仍要符合系统提示中的事实与安全规则。
2. 需要补充事实或图片时可以联网检索，但只使用实际访问过的页面与 https 图片。
3. 返回完整的新稿，不要只返回差异；并在 summary 里用一两句话说明这次改了什么。
4. 输出 JSON，字段为 summary、title、dek、contentMd、social{summary,thread}、sources[{title,url}]。`;
}

async function runEngineOnce(
  db: Db,
  deps: GenerateWritingDeps,
  systemPrompt: string,
  prompt: string,
  jsonSchema: unknown,
): Promise<unknown> {
  if (!isLocalEngineEnabled("claude-code")) {
    throw new Error("写作需要本地 Claude Code，且未被环境变量禁用");
  }
  const settings = deps.engineSettings ?? getExplorationEngineSettings(db);
  const command = deps.command ?? settings.command;
  const runEngine = deps.runEngine ?? defaultRunLocalEngine;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "zodiac-writings-"));
  try {
    return await runEngine("claude-code", command, {
      prompt,
      systemPrompt,
      cwd: tempDir,
      timeoutMs: deps.timeoutMs ?? WRITING_TIMEOUT_MS,
      jsonSchema,
      allowedTools: WRITING_ALLOWED_TOOLS,
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/** Generates a fresh article, reusing the source exploration's evidence. */
export async function generateWriting(
  db: Db,
  writing: Writing,
  deps: GenerateWritingDeps = {},
): Promise<WritingDraft> {
  const context = buildWritingContext(db, writing);
  const answer = await runEngineOnce(
    db,
    deps,
    buildWritingSystemPrompt(writing),
    buildWritingPrompt(context.contextMd),
    WRITING_JSON_SCHEMA,
  );
  return normalizeWritingDraft(answer, { fallbackTopic: writing.topic }).draft;
}

/** Applies one conversational edit and returns the full proposed draft. */
export async function generateWritingEdit(
  db: Db,
  writing: Writing,
  instruction: string,
  deps: GenerateWritingEditDeps = {},
): Promise<{ draft: WritingDraft; summary: string }> {
  const answer = await runEngineOnce(
    db,
    deps,
    buildWritingSystemPrompt(writing),
    buildWritingEditPrompt(writing, instruction, deps.history ?? []),
    WRITING_EDIT_JSON_SCHEMA,
  );
  const normalized = normalizeWritingDraft(answer, {
    fallbackTopic: writing.title ?? writing.topic,
    requireSummary: true,
  });
  return { draft: normalized.draft, summary: normalized.summary ?? "已按你的要求修改文章。" };
}
