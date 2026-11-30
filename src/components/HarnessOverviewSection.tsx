import { Github } from "lucide-react";
import HarnessOverviewButton from "@/components/HarnessOverviewButton";
import { MarkdownView, SectionCard } from "@/components/ui";
import { HARNESS_OVERVIEW_STALE_MINUTES } from "@/lib/db/repositories/harnessOverviews";
import { featureAuditEngineLabel } from "@/lib/features/labels";
import { githubRepoHomeUrl } from "@/lib/overview/links";
import type { Harness, HarnessOverview } from "@/lib/types";

const STALE_MS = HARNESS_OVERVIEW_STALE_MINUTES * 60_000;

function isFreshRunning(overview: HarnessOverview): boolean {
  const started = Date.parse(overview.startedAt);
  if (!Number.isFinite(started)) return false;
  return Date.now() - started < STALE_MS;
}

interface HarnessOverviewSectionProps {
  harnesses: Harness[];
  overviews: HarnessOverview[];
}

/**
 * One AI-written differentiation summary per harness, with inline GitHub links
 * to the exact revision it was generated from. Read-only: regenerating replaces
 * the text; a failed attempt keeps the previous one.
 */
export default function HarnessOverviewSection({
  harnesses,
  overviews,
}: HarnessOverviewSectionProps) {
  if (harnesses.length === 0) return null;
  const byHarness = new Map(overviews.map((overview) => [overview.harnessId, overview]));

  return (
    <SectionCard
      title="功能概览"
      className="mb-5"
      action={<span className="text-[11px] text-muted">AI 生成 · 按 harness 单独更新</span>}
    >
      <div className="grid gap-3 md:grid-cols-2">
        {harnesses.map((harness) => {
          const overview = byHarness.get(harness.id) ?? null;
          const hasOverview = Boolean(overview?.overviewMd);
          const running = overview?.status === "running";
          const freshRunning = running && isFreshRunning(overview);
          const interrupted = running && !freshRunning;
          const repoUrl = githubRepoHomeUrl(harness.repoUrl);

          return (
            <article
              key={harness.id}
              className="flex flex-col gap-3 rounded-xl border border-line bg-surface-2/40 p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-sm font-semibold">{harness.name}</h3>
                {repoUrl ? (
                  <a
                    href={repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-muted hover:text-accent"
                    title="在 GitHub 查看仓库"
                  >
                    <Github size={14} />
                  </a>
                ) : null}
              </div>

              {hasOverview && overview ? (
                <div className="flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-muted">
                  {overview.engine ? <span>{featureAuditEngineLabel(overview.engine)}</span> : null}
                  {overview.rev ? (
                    <span className="font-mono" title={overview.rev}>
                      {overview.rev.slice(0, 10)}
                    </span>
                  ) : null}
                  <span>{overview.updatedAt.slice(0, 10)}</span>
                </div>
              ) : null}

              {hasOverview && overview ? (
                <MarkdownView content={overview.overviewMd} />
              ) : (
                <p className="text-sm text-muted">尚未生成概览，点击生成以了解它的差异化特色。</p>
              )}

              {interrupted ? (
                <p className="text-[11px] text-warning">上次生成已中断，可重新生成。</p>
              ) : null}
              {overview?.status === "failed" && overview.error ? (
                <p className="text-[11px] text-danger">{overview.error}</p>
              ) : null}

              <div className="mt-auto">
                <HarnessOverviewButton
                  harnessId={harness.id}
                  hasOverview={hasOverview}
                  initialRunning={freshRunning}
                />
              </div>
            </article>
          );
        })}
      </div>
    </SectionCard>
  );
}
