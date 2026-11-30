import type { WritingStatus } from "@/lib/types";

const LABELS: Record<WritingStatus, string> = {
  running: "生成中",
  success: "已完成",
  failed: "失败",
};

const STYLES: Record<WritingStatus, string> = {
  running: "border-accent/35 bg-accent-soft text-accent",
  success: "border-success/35 bg-success/10 text-success",
  failed: "border-danger/35 bg-danger/10 text-danger",
};

export default function WritingStatusBadge({ status }: { status: WritingStatus }) {
  return (
    <span
      className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${STYLES[status]}`}
    >
      {LABELS[status]}
    </span>
  );
}
