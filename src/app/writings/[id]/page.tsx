import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, SectionCard } from "@/components/ui";
import WritingActions from "@/components/WritingActions";
import WritingLive from "@/components/WritingLive";
import WritingStatusBadge from "@/components/WritingStatusBadge";
import WritingWorkspace from "@/components/WritingWorkspace";
import { getDb } from "@/lib/db/client";
import { getExploration } from "@/lib/db/repositories/explorations";
import { failStaleWritings, getWriting, listWritingEdits } from "@/lib/db/repositories/writings";
import { parseId } from "@/lib/http/routeHelpers";
import { activeWritingIds } from "@/lib/writings/run";

export const metadata = { title: "文章详情" };

export default async function WritingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) notFound();

  const db = getDb();
  failStaleWritings(db, activeWritingIds());
  const writing = getWriting(db, id);
  if (!writing) notFound();

  const source = writing.sourceExplorationId
    ? getExploration(db, writing.sourceExplorationId)
    : null;
  const edits = writing.status === "success" ? listWritingEdits(db, id) : [];
  const isRunning = writing.status === "running";

  return (
    <div>
      <div className="mb-3 flex items-center gap-2 text-xs text-muted">
        <Link href="/writings" className="hover:text-ink">
          写作
        </Link>
        <span>/</span>
        <span className="font-mono">#{writing.id}</span>
      </div>

      <PageHeader
        title={writing.title ?? writing.topic}
        description={`${writing.title ? `${writing.topic} · ` : ""}${writing.harnessIds.length} 个 harness · 创建于 ${writing.createdAt.slice(0, 16).replace("T", " ")}`}
        actions={isRunning ? undefined : <WritingActions writingId={writing.id} />}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2 text-[11px] text-muted">
        <WritingStatusBadge status={writing.status} />
        {source ? (
          <Link href={`/explore/${source.id}`} className="hover:text-accent">
            来源探索 #{source.id}
          </Link>
        ) : null}
        {writing.finishedAt ? (
          <span>完成于 {writing.finishedAt.slice(0, 16).replace("T", " ")}</span>
        ) : null}
      </div>

      {isRunning ? (
        <div className="mb-5">
          <WritingLive writingId={writing.id} />
        </div>
      ) : null}

      {writing.status === "failed" ? (
        <SectionCard title="生成失败">
          <p className="whitespace-pre-wrap break-words text-xs text-danger">
            {writing.error ?? "未知错误"}
          </p>
          <p className="mt-2 text-[11px] text-muted">
            可以返回写作页重新发起；如果本地 Claude Code 被禁用或命令无效，请到设置页检查。
          </p>
        </SectionCard>
      ) : null}

      {writing.status === "success" && writing.contentMd ? (
        <WritingWorkspace writing={writing} initialEdits={edits} />
      ) : null}
    </div>
  );
}
