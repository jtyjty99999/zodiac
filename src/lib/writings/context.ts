import { getMatrix, type MatrixRow } from "../catalog/matrix";
import type { Db } from "../db/client";
import { listFeatureDetails } from "../db/repositories/catalog";
import { getExploration } from "../db/repositories/explorations";
import { getHarnessById, listHarnesses } from "../db/repositories/harnesses";
import { getHarnessOverview } from "../db/repositories/harnessOverviews";
import { extractKeywordsFor } from "../explore/keywords";
import type { Harness, SupportStatus, Writing } from "../types";
import { MAX_CONTEXT_CHARS } from "./prompt";

const MAX_REPORT_CHARS = 30_000;
const MAX_EVIDENCE_CHARS = 6_000;
const MAX_FEATURE_NOTES_CHARS = 8_000;
const MAX_OVERVIEW_CHARS = 4_000;
const MAX_MATRIX_ROWS = 16;
const MAX_DETAIL_CHARS = 1_200;
const MAX_OVERVIEW_ITEM_CHARS = 1_500;
const MAX_EVIDENCE_FILES = 6;
const MAX_EVIDENCE_SNIPPETS = 2;

export const SUPPORT_LABELS: Record<SupportStatus, string> = {
  yes: "支持",
  partial: "部分支持",
  no: "不支持",
  unknown: "待确认",
};

export class SourceExplorationUnavailableError extends Error {
  constructor(message = "来源探索不存在或尚未完成，无法复用") {
    super(message);
    this.name = "SourceExplorationUnavailableError";
  }
}

export class WritingScopeError extends Error {
  constructor(message = "没有可写的 harness") {
    super(message);
    this.name = "WritingScopeError";
  }
}

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}\n…（已截断）` : trimmed;
}

/** Writing never surfaces Orca, even when an older exploration still lists it. */
export function isExcludedWritingHarness(harness: Pick<Harness, "slug" | "name">): boolean {
  return /(^|[^a-z])orca([^a-z]|$)/i.test(`${harness.slug} ${harness.name}`);
}

function resolveHarnesses(db: Db, ids: number[]): Harness[] {
  const unique = [...new Set(ids)];
  const harnesses = unique
    .map((id) => getHarnessById(db, id))
    .filter((harness): harness is Harness => Boolean(harness))
    .filter((harness) => !isExcludedWritingHarness(harness));
  if (harnesses.length > 0) return harnesses;
  return listHarnesses(db, { enabledOnly: true }).filter(
    (harness) => !isExcludedWritingHarness(harness),
  );
}

export interface WritingScopeInput {
  topic: string;
  sourceExplorationId: number | null;
  harnessIds: number[];
}

export interface WritingScope {
  topic: string;
  harnessIds: number[];
}

/**
 * Resolves a writing's topic and harness scope. A source exploration must be a
 * finished, successful one so its report and evidence can actually be reused.
 */
export function resolveWritingScope(db: Db, input: WritingScopeInput): WritingScope {
  if (input.sourceExplorationId) {
    const exploration = getExploration(db, input.sourceExplorationId);
    if (exploration?.status !== "success" || !exploration.reportMd) {
      throw new SourceExplorationUnavailableError();
    }
    const harnesses = resolveHarnesses(db, exploration.harnessIds);
    return {
      topic: input.topic.trim() || exploration.proposition,
      harnessIds: harnesses.map((harness) => harness.id),
    };
  }

  const harnesses = resolveHarnesses(db, input.harnessIds);
  if (harnesses.length === 0) throw new WritingScopeError();
  return { topic: input.topic.trim(), harnessIds: harnesses.map((harness) => harness.id) };
}

interface MatrixTable {
  markdown: string;
  featureIds: number[];
  rows: MatrixRow[];
}

function buildMatrixTable(
  db: Db,
  topic: string,
  harnesses: Harness[],
  preferredFeatureIds: number[],
): MatrixTable {
  const matrix = getMatrix(db);
  const harnessById = new Map(harnesses.map((harness) => [harness.id, harness]));
  const candidates = matrix.rows.filter((row) =>
    row.cells.some((cell) => harnessById.has(cell.harness.id)),
  );
  const matched = new Set(extractKeywordsFor(db, topic).matchedFeatures.map((item) => item.id));

  let selected: MatrixRow[];
  if (preferredFeatureIds.length > 0) {
    selected = candidates.filter((row) => preferredFeatureIds.includes(row.feature.id));
    if (selected.length === 0) {
      selected = candidates.filter((row) => matched.has(row.feature.id));
    }
  } else {
    selected = candidates.filter((row) => matched.has(row.feature.id));
    if (selected.length === 0) selected = candidates;
  }
  selected = selected.slice(0, MAX_MATRIX_ROWS);
  if (selected.length === 0) return { markdown: "", featureIds: [], rows: [] };

  const header = `| 功能 | ${harnesses.map((harness) => harness.name).join(" | ")} |`;
  const divider = `| --- | ${harnesses.map(() => "---").join(" | ")} |`;
  const lines = selected.map((row) => {
    const cells = harnesses.map((harness) => {
      const cell = row.cells.find((entry) => entry.harness.id === harness.id);
      return cell ? SUPPORT_LABELS[cell.support.status] : "—";
    });
    return `| ${row.feature.name}（${row.feature.key}） | ${cells.join(" | ")} |`;
  });

  return {
    markdown: [header, divider, ...lines].join("\n"),
    featureIds: selected.map((row) => row.feature.id),
    rows: selected,
  };
}

function buildFeatureNotes(
  db: Db,
  featureIds: number[],
  featureNames: Map<number, string>,
  harnesses: Harness[],
): string {
  if (featureIds.length === 0) return "";
  const harnessById = new Map(harnesses.map((harness) => [harness.id, harness]));
  const sections: string[] = [];
  let budget = MAX_FEATURE_NOTES_CHARS;

  for (const featureId of featureIds) {
    if (budget <= 0) break;
    const featureName = featureNames.get(featureId) ?? `功能 #${featureId}`;
    for (const detail of listFeatureDetails(db, featureId)) {
      if (budget <= 0) break;
      const harness = harnessById.get(detail.harnessId);
      if (!harness) continue;
      const text = `### ${featureName} · ${harness.name}\n${clip(detail.detailMd, MAX_DETAIL_CHARS)}`;
      sections.push(text);
      budget -= text.length;
    }
  }

  return sections.join("\n\n");
}

function buildSourceEvidence(db: Db, writing: Writing, harnesses: Harness[]): string {
  if (!writing.sourceExplorationId) return "";
  const exploration = getExploration(db, writing.sourceExplorationId);
  const evidence = exploration?.evidence;
  if (!exploration || !evidence) return "";

  const harnessById = new Map(harnesses.map((harness) => [harness.id, harness]));
  const lines: string[] = [];
  let budget = MAX_EVIDENCE_CHARS;

  for (const entry of evidence.harnesses) {
    if (!harnessById.has(entry.harnessId) || budget <= 0) continue;
    const heading = `- ${entry.name}（${entry.slug}，rev ${entry.rev?.slice(0, 10) ?? "未知"}，${entry.status}）`;
    lines.push(heading);
    budget -= heading.length;

    for (const file of entry.files.slice(0, MAX_EVIDENCE_FILES)) {
      if (budget <= 0) break;
      const fileLine = `  - ${file.path}（${file.total} 行命中）`;
      lines.push(fileLine);
      budget -= fileLine.length;
      for (const snippet of file.snippets.slice(0, MAX_EVIDENCE_SNIPPETS)) {
        if (budget <= 0) break;
        const snippetLine = `    - ${snippet.text}`;
        lines.push(snippetLine);
        budget -= snippetLine.length;
      }
    }
  }

  return lines.join("\n");
}

function buildOverviews(db: Db, harnesses: Harness[]): string {
  const sections: string[] = [];
  let budget = MAX_OVERVIEW_CHARS;
  for (const harness of harnesses) {
    if (budget <= 0) break;
    const overview = getHarnessOverview(db, harness.id);
    if (overview?.status !== "success" || !overview.overviewMd) continue;
    const text = `### ${harness.name}\n${clip(overview.overviewMd, MAX_OVERVIEW_ITEM_CHARS)}`;
    sections.push(text);
    budget -= text.length;
  }
  return sections.join("\n\n");
}

export interface WritingContext {
  contextMd: string;
  harnessIds: number[];
}

/** Rebuilds the reusable evidence/catalog context for one writing. */
export function buildWritingContext(db: Db, writing: Writing): WritingContext {
  const harnesses = resolveHarnesses(db, writing.harnessIds);
  const exploration = writing.sourceExplorationId
    ? getExploration(db, writing.sourceExplorationId)
    : null;

  const preferredFeatureIds = [
    ...new Set([
      ...(exploration?.matchedFeatures.map((feature) => feature.id) ?? []),
      ...(exploration?.evidence?.relatedFeatures.map((feature) => feature.featureId) ?? []),
    ]),
  ];
  const matrix = buildMatrixTable(db, writing.topic, harnesses, preferredFeatureIds);
  const featureNames = new Map<number, string>();
  for (const feature of exploration?.matchedFeatures ?? []) {
    featureNames.set(feature.id, feature.name);
  }
  for (const row of matrix.rows) {
    featureNames.set(row.feature.id, row.feature.name);
  }
  const featureIds = [...new Set([...preferredFeatureIds, ...matrix.featureIds])];
  const featureNotes = buildFeatureNotes(db, featureIds, featureNames, harnesses);
  const overviews = buildOverviews(db, harnesses);
  const evidence = buildSourceEvidence(db, writing, harnesses);

  const sections: string[] = [
    "## 写作任务",
    `命题：${writing.topic}`,
    `日期：${new Date().toISOString().slice(0, 10)}`,
    "",
    "## 可写的 harness",
    harnesses
      .map(
        (harness) =>
          `- ${harness.name}（slug: ${harness.slug}，仓库: ${harness.repoUrl}，分支: ${harness.branch}）`,
      )
      .join("\n"),
  ];

  if (exploration) {
    sections.push(
      "",
      `## 来源探索 #${exploration.id}`,
      `原始命题：${exploration.proposition}`,
      `探索引擎：${exploration.engine}`,
      "",
      "### 探索报告（主要事实依据）",
      clip(exploration.reportMd ?? "", MAX_REPORT_CHARS),
    );
    if (evidence) {
      sections.push("", "### 代码证据链（来自原探索，无需重新检索）", evidence);
    }
  }

  if (matrix.markdown) {
    sections.push("", "## 功能目录对比", matrix.markdown);
  } else {
    sections.push(
      "",
      "## 功能目录对比",
      "（未匹配到功能目录条目，请基于报告谨慎对比，不要臆造。）",
    );
  }

  if (featureNotes) {
    sections.push("", "## 实现细节摘录", featureNotes);
  }
  if (overviews) {
    sections.push("", "## Harness 概览", overviews);
  }
  if (writing.extraInstructions) {
    sections.push(
      "",
      "## 用户的额外要求（仅影响表达与侧重）",
      clip(writing.extraInstructions, 2_000),
    );
  }

  return {
    contextMd: clip(sections.join("\n"), MAX_CONTEXT_CHARS),
    harnessIds: harnesses.map((harness) => harness.id),
  };
}
