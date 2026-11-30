import { AtSign, ExternalLink, Github, Globe, Loader2 } from "lucide-react";
import Link from "next/link";
import TrendTrackButton from "@/components/TrendTrackButton";
import { EmptyState, RelativeTime, SectionCard } from "@/components/ui";
import {
  heatBand,
  isTrackedTrendItem,
  type TrendHeatTone,
  type TrendViewCounts,
  type TrendViewScope,
} from "@/lib/trends/keys";
import type { Harness, TrendItem, TrendLink, TrendReport } from "@/lib/types";

const ESTIMATE_NOTE =
  "热度为 AI 基于公开网页讨论的 0–100 估算值，不是 X 平台的点赞、转推或提及数；结果可能遗漏，也可能高估。";

const HEAT_BAR: Record<TrendHeatTone, string> = {
  danger: "bg-danger",
  warning: "bg-warning",
  accent: "bg-accent",
  muted: "bg-muted/60",
};

const HEAT_TEXT: Record<TrendHeatTone, string> = {
  danger: "text-danger",
  warning: "text-warning",
  accent: "text-accent",
  muted: "text-muted",
};

const HEAT_BADGE: Record<TrendHeatTone, string> = {
  danger: "border-danger/35 bg-danger/10 text-danger",
  warning: "border-warning/35 bg-warning/10 text-warning",
  accent: "border-accent/35 bg-accent-soft text-accent",
  muted: "border-line bg-surface-2 text-muted",
};

const SCOPE_LABELS: Record<TrendViewScope, string> = {
  all: "全部",
  new: "新增",
  tracked: "已跟踪",
};

const compactNumber = new Intl.NumberFormat("zh-CN", {
  notation: "compact",
  maximumFractionDigits: 1,
});

const SOURCE_ICONS = { x: AtSign, github: Github, web: Globe } as const;
const SOURCE_LABELS = { x: "X", github: "GitHub", web: "网页" } as const;

export function TrendDisclaimer() {
  return (
    <section className="card mb-4 p-4 text-[12px] leading-relaxed text-muted">
      <p className="font-medium text-ink">数据来源说明</p>
      <p className="mt-1">
        本页通过本地 Claude Code 联网检索公开网页（博客、技术媒体、Hacker News、Reddit、GitHub
        等）来发现近期讨论较多的 coding agent harness。未直连 X API，X
        链接只在检索到时作为来源展示。{ESTIMATE_NOTE}
        GitHub 星标/分叉为扫描时的快照。
      </p>
    </section>
  );
}

function SourceLink({ link }: { link: TrendLink }) {
  const Icon = SOURCE_ICONS[link.kind];
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="chip max-w-full hover:border-accent/40 hover:text-ink"
      title={link.url}
    >
      <Icon size={12} />
      <span className="truncate">{link.title || SOURCE_LABELS[link.kind]}</span>
      <ExternalLink size={10} className="shrink-0" />
    </a>
  );
}

function TrendCard({
  item,
  rank,
  reportId,
  tracked,
}: {
  item: TrendItem;
  rank: number;
  reportId: number;
  tracked: Map<string, Harness>;
}) {
  const band = heatBand(item.heatScore);
  const trackedAlready = isTrackedTrendItem(item, tracked);

  return (
    <article className="card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-[12px] font-semibold tabular-nums text-muted">
            {String(rank).padStart(2, "0")}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-semibold">{item.name}</h3>
              <span
                className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${HEAT_BADGE[band.tone]}`}
              >
                {band.label}
              </span>
              <span className="text-[11px] text-muted">AI 估算</span>
            </div>
            {item.repoUrl ? (
              <a
                href={item.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-0.5 block truncate text-[11px] text-muted hover:text-accent"
              >
                {item.repoUrl}
              </a>
            ) : (
              <span className="mt-0.5 block text-[11px] text-muted">未提供仓库地址</span>
            )}
          </div>
        </div>
        <div className="shrink-0">
          {item.repoUrl ? (
            <TrendTrackButton
              reportId={reportId}
              itemKey={item.key}
              alreadyTracked={trackedAlready}
            />
          ) : (
            <span className="text-[11px] text-muted">无仓库，无法跟踪</span>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
          <div
            className={`h-full rounded-full ${HEAT_BAR[band.tone]}`}
            style={{ width: `${item.heatScore}%` }}
          />
        </div>
        <span
          className={`text-sm font-semibold tabular-nums ${HEAT_TEXT[band.tone]}`}
          title="AI 估算热度，0–100"
        >
          {item.heatScore}
          <span className="ml-0.5 text-[11px] font-normal text-muted">/100</span>
        </span>
      </div>

      {item.heatReasons.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {item.heatReasons.map((reason) => (
            <span key={reason} className="chip">
              {reason}
            </span>
          ))}
        </div>
      ) : null}

      <p className="mt-3 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink/90">
        {item.summary}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
        {item.github ? (
          <>
            <span>★ {compactNumber.format(item.github.stars)}</span>
            <span>Fork {compactNumber.format(item.github.forks)}</span>
            <span>
              最近推送 {item.github.pushedAt ? <RelativeTime iso={item.github.pushedAt} /> : "未知"}
            </span>
          </>
        ) : item.repoUrl ? (
          <span>GitHub 数据不可用</span>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-muted">来源</span>
        {item.links.map((link) => (
          <SourceLink key={link.url} link={link} />
        ))}
      </div>
    </article>
  );
}

function ViewFilter({
  reportId,
  view,
  counts,
}: {
  reportId: number;
  view: TrendViewScope;
  counts: TrendViewCounts;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted">按跟踪状态</span>
      {(["all", "new", "tracked"] as const).map((scope) => (
        <Link
          key={scope}
          href={`/trends?report=${reportId}&view=${scope}`}
          className={`btn px-3 py-1 text-xs ${view === scope ? "btn-primary" : ""}`}
          aria-current={view === scope ? "page" : undefined}
        >
          {SCOPE_LABELS[scope]} {counts[scope]}
        </Link>
      ))}
    </div>
  );
}

export interface TrendReportViewProps {
  report: TrendReport;
  items: TrendItem[];
  counts: TrendViewCounts;
  view: TrendViewScope;
  tracked: Map<string, Harness>;
}

export default function TrendReportView({
  report,
  items,
  counts,
  view,
  tracked,
}: TrendReportViewProps) {
  if (report.status === "running") {
    return (
      <SectionCard title={`近 ${report.windowDays} 天扫描`}>
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 size={15} className="animate-spin text-accent" />
          正在检索公开讨论，通常需要 3–7 分钟；可以离开页面，稍后再看。
        </div>
        <p className="mt-2 text-[11px] text-muted">
          开始于 <RelativeTime iso={report.startedAt} />
        </p>
      </SectionCard>
    );
  }

  if (report.status === "failed") {
    return (
      <SectionCard title={`近 ${report.windowDays} 天扫描失败`}>
        <p className="text-sm text-danger">{report.error ?? "扫描失败，原因未知"}</p>
        <p className="mt-2 text-[12px] text-muted">
          可以重新扫描，或在下方历史里切回上一期成功报告。开始于{" "}
          <RelativeTime iso={report.startedAt} />
        </p>
      </SectionCard>
    );
  }

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12px] text-muted">
          近 {report.windowDays} 天 · {counts.all} 个 harness · 生成于{" "}
          <RelativeTime iso={report.finishedAt ?? report.startedAt} />
        </div>
      </div>

      <ViewFilter reportId={report.id} view={view} counts={counts} />

      {items.length === 0 ? (
        <EmptyState
          title={view === "new" ? "没有新增的 harness" : "该视图没有条目"}
          hint={
            view === "tracked" ? "还没有把扫描结果加入跟踪。" : "切换到「全部」查看本期所有条目。"
          }
        />
      ) : (
        <div className="space-y-3">
          {items.map((item, index) => (
            <TrendCard
              key={item.key}
              item={item}
              rank={index + 1}
              reportId={report.id}
              tracked={tracked}
            />
          ))}
        </div>
      )}
    </section>
  );
}
