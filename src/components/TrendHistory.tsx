import Link from "next/link";
import { RelativeTime } from "@/components/ui";
import type { TrendViewScope } from "@/lib/trends/keys";
import type { TrendReportStatus, TrendReportSummary } from "@/lib/types";

const STATUS_LABELS: Record<TrendReportStatus, string> = {
  running: "扫描中",
  success: "已完成",
  failed: "失败",
};

interface TrendHistoryProps {
  reports: TrendReportSummary[];
  selectedId: number | null;
  view: TrendViewScope;
}

export default function TrendHistory({ reports, selectedId, view }: TrendHistoryProps) {
  if (reports.length === 0) return null;

  return (
    <section className="mb-4">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-xs font-medium text-muted">历史报告</h2>
        <span className="text-[11px] text-muted">最近 {reports.length} 次</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {reports.map((report) => {
          const active = report.id === selectedId;
          return (
            <Link
              key={report.id}
              href={`/trends?report=${report.id}&view=${view}`}
              className={`chip transition-colors ${
                active
                  ? "border-accent/50 bg-accent-soft text-ink"
                  : "hover:border-accent/40 hover:text-ink"
              }`}
            >
              <RelativeTime iso={report.startedAt} />
              <span>· 近 {report.windowDays} 天</span>
              <span>· {report.itemCount} 条</span>
              <span
                className={
                  report.status === "success"
                    ? "text-success"
                    : report.status === "running"
                      ? "text-accent"
                      : "text-danger"
                }
              >
                · {STATUS_LABELS[report.status]}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
