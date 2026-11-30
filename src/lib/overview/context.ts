import { getMatrix, type HarnessCoverage } from "../catalog/matrix";
import type { Db } from "../db/client";
import { getDb } from "../db/client";
import type { Feature, FeatureSupport, Harness, SupportStatus } from "../types";

export const MAX_DIGEST_CHARS = 6_000;
export const MAX_DIFFERENTIATING_FEATURES = 12;
export const MAX_GAP_FEATURES = 5;
const MAX_NOTE_CHARS = 120;

const STATUS_LABELS: Record<SupportStatus, string> = {
  yes: "支持",
  partial: "部分支持",
  no: "不支持",
  unknown: "未知",
};

const SUPPORTED: ReadonlySet<SupportStatus> = new Set(["yes", "partial"]);

interface FeatureLine {
  feature: Feature;
  support: FeatureSupport;
}

function isSupported(status: SupportStatus): boolean {
  return SUPPORTED.has(status);
}

function noteSuffix(support: FeatureSupport): string {
  const note = support.notes?.trim();
  if (!note) return "";
  const clipped = note.length > MAX_NOTE_CHARS ? `${note.slice(0, MAX_NOTE_CHARS)}…` : note;
  return ` — ${clipped}`;
}

function coverageSection(harness: Harness, coverage: HarnessCoverage | undefined): string {
  if (!coverage) return "";
  return `### 覆盖率\n${harness.name}：✓ ${coverage.yes} · ◐ ${coverage.partial} · ✗ ${coverage.no} · ? ${coverage.unknown}（覆盖率 ${coverage.score}%）`;
}

function differentiatingSection(lines: FeatureLine[]): string {
  if (lines.length === 0)
    return "### 差异化能力（其他 harness 均不支持或不详）\n（暂无：该 harness 没有单独支持的能力）";
  const shown = lines.slice(0, MAX_DIFFERENTIATING_FEATURES);
  const items = shown.map(
    ({ feature, support }) =>
      `- ${feature.name}（${feature.key}）：${STATUS_LABELS[support.status]}${noteSuffix(support)}`,
  );
  const hidden = lines.length - shown.length;
  if (hidden > 0) items.push(`- 其余 ${hidden} 个差异化功能点未列出`);
  return `### 差异化能力（其他 harness 均不支持或不详）\n${items.join("\n")}`;
}

function gapSection(lines: FeatureLine[]): string {
  if (lines.length === 0) return "";
  const shown = lines.slice(0, MAX_GAP_FEATURES);
  const items = shown.map(
    ({ feature, support }) =>
      `- ${feature.name}（${feature.key}）：${STATUS_LABELS[support.status]}${noteSuffix(support)}`,
  );
  return `### 明显缺口（其他 harness 支持，该 harness 不支持或未知）\n${items.join("\n")}`;
}

/**
 * Builds the compact matrix positioning given to the model. Matrix data is a
 * database fact, so the overview can say "only this harness supports X" instead
 * of relying on code impressions alone.
 */
export function buildHarnessDigest(db: Db = getDb(), harnessId: number): string {
  const matrix = getMatrix(db);
  const harness = matrix.harnesses.find((entry) => entry.id === harnessId);
  if (!harness) throw new Error(`Harness not found: ${harnessId}`);
  const others = matrix.harnesses.filter((entry) => entry.id !== harnessId);

  const differentiating: FeatureLine[] = [];
  const gaps: Array<FeatureLine & { supporters: number }> = [];

  for (const row of matrix.rows) {
    const cells = new Map(row.cells.map((cell) => [cell.harness.id, cell.support]));
    const target = cells.get(harnessId);
    if (!target) continue;
    const otherStatuses = others.map((other) => cells.get(other.id)?.status ?? "unknown");

    if (isSupported(target.status) && otherStatuses.every((status) => !isSupported(status))) {
      differentiating.push({ feature: row.feature, support: target });
    }
    if (!isSupported(target.status) && otherStatuses.some((status) => isSupported(status))) {
      gaps.push({
        feature: row.feature,
        support: target,
        supporters: otherStatuses.filter((status) => isSupported(status)).length,
      });
    }
  }

  differentiating.sort((a, b) => {
    const aWeight = a.support.status === "yes" ? 1 : 0;
    const bWeight = b.support.status === "yes" ? 1 : 0;
    return bWeight - aWeight;
  });
  gaps.sort((a, b) => b.supporters - a.supporters);

  const sections = [
    coverageSection(
      harness,
      matrix.coverage.find((entry) => entry.harness.id === harnessId),
    ),
    differentiatingSection(differentiating),
    gapSection(gaps),
  ].filter(Boolean);

  return sections.join("\n\n").slice(0, MAX_DIGEST_CHARS);
}
