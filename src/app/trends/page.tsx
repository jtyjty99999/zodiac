import TrendHistory from "@/components/TrendHistory";
import TrendReportView, { TrendDisclaimer } from "@/components/TrendReportView";
import TrendScanBar from "@/components/TrendScanBar";
import { EmptyState, PageHeader } from "@/components/ui";
import { getDb } from "@/lib/db/client";
import { listHarnesses } from "@/lib/db/repositories/harnesses";
import {
  failStaleTrendReports,
  getTrendReport,
  listTrendReports,
} from "@/lib/db/repositories/trendReports";
import { isLocalEngineEnabled } from "@/lib/explore/engineSettings";
import {
  filterTrendItemsByScope,
  parseTrendView,
  type TrendViewCounts,
  trackedRepoKeys,
} from "@/lib/trends/keys";
import { DEFAULT_TREND_WINDOW_DAYS } from "@/lib/trends/prompt";
import { activeTrendReportIds } from "@/lib/trends/run";

export const metadata = { title: "趋势雷达" };

const EMPTY_COUNTS: TrendViewCounts = { all: 0, new: 0, tracked: 0 };

interface SearchParams {
  report?: string;
  view?: string;
}

export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const db = getDb();
  failStaleTrendReports(db, activeTrendReportIds());

  const reports = listTrendReports(db);
  const tracked = trackedRepoKeys(listHarnesses(db));
  const view = parseTrendView(params.view);

  const requestedId = Number.parseInt(params.report ?? "", 10);
  const selectedSummary = reports.find((report) => report.id === requestedId) ?? reports[0] ?? null;
  const report = selectedSummary ? getTrendReport(db, selectedSummary.id) : null;
  const running = reports.find((entry) => entry.status === "running") ?? null;

  const filtered =
    report?.status === "success"
      ? filterTrendItemsByScope(report.items, tracked, view)
      : { items: [], counts: EMPTY_COUNTS };

  return (
    <div>
      <PageHeader
        title="趋势雷达"
        description="扫描最近 3/7/14 天公开网页与 X 上的 coding agent harness 讨论，用 AI 估算热度，并可一键加入跟踪。未直连 X API。"
      />

      <TrendScanBar
        initialWindowDays={report?.windowDays ?? DEFAULT_TREND_WINDOW_DAYS}
        runningReportId={running?.id ?? null}
        hasReports={reports.length > 0}
        disabled={!isLocalEngineEnabled("claude-code")}
      />

      <TrendDisclaimer />

      {reports.length > 0 ? (
        <TrendHistory reports={reports} selectedId={report?.id ?? null} view={view} />
      ) : null}

      {report ? (
        <TrendReportView
          report={report}
          items={filtered.items}
          counts={filtered.counts}
          view={view}
          tracked={tracked}
        />
      ) : (
        <EmptyState
          title="还没有趋势报告"
          hint="点击「开始扫描」，本地 Claude Code 会检索最近的公开讨论，通常需要 3–7 分钟。"
        />
      )}
    </div>
  );
}
