import Link from "next/link";
import { EmptyState, PageHeader, RelativeTime, SectionCard } from "@/components/ui";
import WritingForm from "@/components/WritingForm";
import WritingPromptEditor from "@/components/WritingPromptEditor";
import WritingStatusBadge from "@/components/WritingStatusBadge";
import { getDb } from "@/lib/db/client";
import { getExploration, listExplorations } from "@/lib/db/repositories/explorations";
import { listHarnesses } from "@/lib/db/repositories/harnesses";
import {
  failStaleWritings,
  findRunningWriting,
  listWritings,
} from "@/lib/db/repositories/writings";
import { parseId } from "@/lib/http/routeHelpers";
import { isExcludedWritingHarness } from "@/lib/writings/context";
import { DEFAULT_WRITING_PROMPT } from "@/lib/writings/prompt";
import { getWritingPrompt } from "@/lib/writings/promptSetting";
import { activeWritingIds } from "@/lib/writings/run";

export const metadata = { title: "写作" };

export default async function WritingsPage({
  searchParams,
}: {
  searchParams: Promise<{ source?: string }>;
}) {
  const { source: rawSource } = await searchParams;
  const sourceId = rawSource ? parseId(rawSource) : null;

  const db = getDb();
  failStaleWritings(db, activeWritingIds());

  const harnesses = listHarnesses(db).filter((harness) => !isExcludedWritingHarness(harness));
  const harnessById = new Map(harnesses.map((harness) => [harness.id, harness]));
  const explorations = listExplorations(db, 30)
    .filter((exploration) => exploration.status === "success" && exploration.reportMd)
    .map((exploration) => ({
      id: exploration.id,
      proposition: exploration.proposition,
      harnessIds: exploration.harnessIds.filter((id) => harnessById.has(id)),
    }));
  const sourceExploration = sourceId ? getExploration(db, sourceId) : null;
  const source =
    sourceExploration && sourceExploration.status === "success" && sourceExploration.reportMd
      ? {
          id: sourceExploration.id,
          proposition: sourceExploration.proposition,
          harnessIds: sourceExploration.harnessIds.filter((id) => harnessById.has(id)),
        }
      : null;
  const sourceOptions =
    source && !explorations.some((item) => item.id === source.id)
      ? [source, ...explorations]
      : explorations;

  const writings = listWritings(db);
  const busy = activeWritingIds().length > 0 || findRunningWriting(db) !== null;
  const prompt = getWritingPrompt(db);

  return (
    <div>
      <PageHeader
        title="写作"
        description="把探索结果写成可发布的技术科普：场景优先、图文并茂；复用探索证据，并允许联网补充资料与图片。"
      />

      <SectionCard title="发起写作">
        <WritingForm
          harnesses={harnesses.map((harness) => ({
            id: harness.id,
            name: harness.name,
            enabled: harness.enabled,
          }))}
          explorations={sourceOptions}
          source={source}
          busy={busy}
        />
        <div className="mt-4 border-t border-line pt-3">
          <WritingPromptEditor initialPrompt={prompt} defaultPrompt={DEFAULT_WRITING_PROMPT} />
        </div>
      </SectionCard>

      <SectionCard title="历史文章" className="mt-6">
        {writings.length === 0 ? (
          <EmptyState
            title="还没有文章"
            hint="输入命题或从一次已完成探索发起，文章会自动保存在这里。"
          />
        ) : (
          <ul className="divide-y divide-line">
            {writings.map((writing) => {
              const scope =
                writing.harnessIds.length === 0
                  ? "全部 harness"
                  : writing.harnessIds
                      .map((id) => harnessById.get(id)?.name ?? `已删除 #${id}`)
                      .join(" / ");
              return (
                <li key={writing.id}>
                  <Link
                    href={`/writings/${writing.id}`}
                    className="flex flex-col gap-1.5 py-3 transition-colors first:pt-0 last:pb-0 hover:text-accent"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <WritingStatusBadge status={writing.status} />
                      <span className="text-sm font-medium">{writing.title ?? writing.topic}</span>
                    </span>
                    <span className="text-[11px] text-muted">
                      {scope} · <RelativeTime iso={writing.updatedAt} />
                      {writing.sourceExplorationId ? (
                        <> · 来源探索 #{writing.sourceExplorationId}</>
                      ) : null}
                    </span>
                    {writing.title ? (
                      <span className="line-clamp-1 text-xs text-muted">{writing.topic}</span>
                    ) : null}
                    {writing.status === "failed" && writing.error ? (
                      <span className="line-clamp-1 text-[11px] text-danger">{writing.error}</span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
