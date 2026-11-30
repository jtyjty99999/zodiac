"use client";

import { PenLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

const MIN_TOPIC_LENGTH = 5;
const MAX_TOPIC_LENGTH = 600;
const MAX_EXTRA_LENGTH = 2_000;

interface HarnessOption {
  id: number;
  name: string;
  enabled: boolean;
}

interface ExplorationOption {
  id: number;
  proposition: string;
  harnessIds: number[];
}

interface StartPayload {
  success: boolean;
  error?: string | null;
  data?: { writing?: { id?: number } };
}

interface WritingFormProps {
  harnesses: HarnessOption[];
  explorations: ExplorationOption[];
  source: ExplorationOption | null;
  busy: boolean;
}

export default function WritingForm({ harnesses, explorations, source, busy }: WritingFormProps) {
  const router = useRouter();
  const [sourceId, setSourceId] = useState<number | null>(source?.id ?? null);
  const [topic, setTopic] = useState(source?.proposition ?? "");
  const [selected, setSelected] = useState<number[]>(
    source ? source.harnessIds : harnesses.filter((item) => item.enabled).map((item) => item.id),
  );
  const [extra, setExtra] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeSource = sourceId
    ? (explorations.find((item) => item.id === sourceId) ?? source)
    : null;
  const locked = activeSource !== null;
  const trimmed = topic.trim();
  const tooShort = trimmed.length < MIN_TOPIC_LENGTH;
  const disabled =
    submitting || busy || tooShort || (!locked && selected.length === 0) || harnesses.length === 0;

  const pickSource = (value: string) => {
    if (!value) {
      setSourceId(null);
      setSelected(harnesses.filter((item) => item.enabled).map((item) => item.id));
      return;
    }
    const id = Number(value);
    const picked = explorations.find((item) => item.id === id) ?? null;
    setSourceId(id);
    if (picked) {
      setTopic(picked.proposition);
      setSelected(picked.harnessIds);
    }
  };

  const toggle = (id: number) => {
    if (locked) return;
    setSelected((previous) =>
      previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id],
    );
  };

  const submit = async () => {
    if (disabled) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/writings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: trimmed,
          sourceExplorationId: sourceId,
          harnessIds: selected,
          extraInstructions: extra.trim() || null,
        }),
      });
      const payload = (await response.json()) as StartPayload;
      const id = payload.data?.writing?.id;
      if (!response.ok || !payload.success || !id) {
        setError(payload.error ?? "写作提交失败");
        return;
      }
      router.push(`/writings/${id}`);
    } catch {
      setError("网络错误，无法提交写作");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label className="label mb-1.5 block" htmlFor="writing-topic">
          写作命题
        </label>
        <textarea
          id="writing-topic"
          className="input min-h-24 w-full resize-y"
          placeholder="例如：为什么 coding agent 需要上下文压缩？讲讲它在真实开发中的用法"
          maxLength={MAX_TOPIC_LENGTH}
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
        />
        <div className="mt-1 flex justify-between text-[11px] text-muted">
          <span>文章会面向社交平台：场景优先、浅显易懂，并保留功能对比与实现概览。</span>
          <span className="tabular-nums">
            {topic.length} / {MAX_TOPIC_LENGTH}
          </span>
        </div>
      </div>

      <div>
        <label className="label mb-1.5 block" htmlFor="writing-source">
          基于已有探索（可选）
        </label>
        <select
          id="writing-source"
          className="input w-full"
          value={sourceId ?? ""}
          onChange={(event) => pickSource(event.target.value)}
          disabled={source !== null}
        >
          <option value="">不基于探索，直接从命题开始</option>
          {explorations.map((exploration) => (
            <option key={exploration.id} value={exploration.id}>
              #{exploration.id} {exploration.proposition}
            </option>
          ))}
        </select>
        {activeSource ? (
          <p className="mt-1 text-[11px] text-accent">
            将复用探索 #{activeSource.id} 的报告、功能支持与代码证据，无需重新检索代码。
          </p>
        ) : (
          <p className="mt-1 text-[11px] text-muted">
            选择已完成探索可直接复用证据链；否则从功能目录中匹配相关功能点。
          </p>
        )}
      </div>

      <div>
        <span className="label mb-1.5 block">参与对比的 harness</span>
        {harnesses.length === 0 ? (
          <p className="text-xs text-muted">尚未添加任何 harness，请先到 Harness 管理页添加。</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {harnesses.map((harness) => {
              const checked = selected.includes(harness.id);
              return (
                <label
                  key={harness.id}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                    checked
                      ? "border-accent/40 bg-accent-soft text-ink"
                      : "border-line bg-surface-2 text-muted"
                  } ${locked ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}
                >
                  <input
                    type="checkbox"
                    className="accent-[var(--color-accent)]"
                    checked={checked}
                    onChange={() => toggle(harness.id)}
                    disabled={locked}
                  />
                  {harness.name}
                  {harness.enabled ? null : <span className="text-[10px]">（停用）</span>}
                </label>
              );
            })}
          </div>
        )}
        <p className="mt-1 text-[11px] text-muted">
          {locked ? "范围已锁定为来源探索的 harness。" : `将对比 ${selected.length} 个 harness。`}
        </p>
      </div>

      <div>
        <label className="label mb-1.5 block" htmlFor="writing-extra">
          额外要求（可选）
        </label>
        <textarea
          id="writing-extra"
          className="input min-h-16 w-full resize-y"
          placeholder="例如：多讲真实工作流中的使用场景；少贴代码；结尾引导读者试用。"
          maxLength={MAX_EXTRA_LENGTH}
          value={extra}
          onChange={(event) => setExtra(event.target.value)}
        />
        <div className="mt-1 text-right text-[11px] tabular-nums text-muted">
          {extra.length} / {MAX_EXTRA_LENGTH}
        </div>
      </div>

      {error ? <p className="text-xs text-danger">{error}</p> : null}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" onClick={submit} disabled={disabled}>
          <PenLine size={13} className={submitting ? "animate-spin" : ""} />
          {submitting ? "提交中…" : busy ? "已有写作进行中" : "开始写作"}
        </button>
        {busy ? (
          <span className="text-[11px] text-muted">
            同一时间只允许一个写作任务，请等待当前任务完成。
          </span>
        ) : tooShort && trimmed.length > 0 ? (
          <span className="text-[11px] text-muted">命题至少 {MIN_TOPIC_LENGTH} 个字符。</span>
        ) : null}
      </div>
    </div>
  );
}
