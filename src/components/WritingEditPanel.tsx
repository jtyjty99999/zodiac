"use client";

import { Check, Eye, Loader2, Send, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { WritingDraft, WritingEdit } from "@/lib/types";

const POLL_INTERVAL_MS = 2500;
const MAX_INSTRUCTION = 2_000;

interface EditsPayload {
  success: boolean;
  error?: string | null;
  data?: { edits?: WritingEdit[] };
}

interface EditPayload {
  success: boolean;
  error?: string | null;
  data?: { edit?: WritingEdit };
}

interface PreviewState {
  editId: number;
  draft: WritingDraft;
  summary: string | null;
}

const STATUS_LABELS: Record<WritingEdit["status"], string> = {
  running: "生成中",
  success: "已完成",
  failed: "失败",
};

export default function WritingEditPanel({
  writingId,
  initialEdits,
  onApplyDraft,
}: {
  writingId: number;
  initialEdits: WritingEdit[];
  onApplyDraft: (draft: WritingDraft) => void;
}) {
  const [edits, setEdits] = useState<WritingEdit[]>(initialEdits);
  const [instruction, setInstruction] = useState("");
  const [sending, setSending] = useState(false);
  const [polling, setPolling] = useState(initialEdits.some((edit) => edit.status === "running"));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<number | null>(null);
  const [applying, setApplying] = useState(false);
  const previewRef = useRef<PreviewState | null>(null);
  previewRef.current = preview;

  useEffect(() => {
    if (!polling) return;
    let stopped = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const response = await fetch(`/api/writings/${writingId}/edits`, {
            cache: "no-store",
          });
          const payload = (await response.json()) as EditsPayload;
          if (stopped || !response.ok || !payload.success || !payload.data?.edits) return;
          setEdits(payload.data.edits);
          if (!payload.data.edits.some((edit) => edit.status === "running")) {
            setPolling(false);
            setNotice("AI 修改已完成，可以查看改动并应用到草稿。");
          }
        } catch {
          // Keep polling; transient network errors are retried by the interval.
        }
      })();
    }, POLL_INTERVAL_MS);

    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [polling, writingId]);

  const trimmed = instruction.trim();
  const canSend = !sending && !polling && trimmed.length >= 2;

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/writings/${writingId}/edits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: trimmed }),
      });
      const payload = (await response.json()) as EditPayload;
      const edit = payload.data?.edit;
      if (!response.ok || !payload.success || !edit) {
        setError(payload.error ?? "AI 编辑提交失败");
        return;
      }
      setEdits((previous) => [edit, ...previous]);
      setInstruction("");
      setPolling(true);
    } catch {
      setError("网络错误，无法提交 AI 编辑");
    } finally {
      setSending(false);
    }
  };

  const openPreview = async (editId: number) => {
    setLoadingPreview(editId);
    setError(null);
    try {
      const response = await fetch(`/api/writings/${writingId}/edits/${editId}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as EditPayload;
      const edit = payload.data?.edit;
      if (!response.ok || !payload.success || !edit?.result) {
        setError(payload.error ?? "无法读取这次修改的结果");
        return;
      }
      setPreview({ editId, draft: edit.result, summary: edit.summary });
    } catch {
      setError("网络错误，无法读取修改结果");
    } finally {
      setLoadingPreview(null);
    }
  };

  const applyPreview = async () => {
    const current = previewRef.current;
    if (!current || applying) return;
    setApplying(true);
    setError(null);
    try {
      const response = await fetch(`/api/writings/${writingId}/edits/${current.editId}/apply`, {
        method: "POST",
      });
      const payload = (await response.json()) as { success: boolean; error?: string | null };
      if (!response.ok || !payload.success) {
        setError(payload.error ?? "应用失败");
        return;
      }
      onApplyDraft(current.draft);
      const appliedAt = new Date().toISOString();
      setEdits((previous) =>
        previous.map((edit) => (edit.id === current.editId ? { ...edit, appliedAt } : edit)),
      );
      setPreview(null);
      setNotice("已应用到编辑器草稿；检查无误后点「保存文章」才会写入数据库。");
    } catch {
      setError("网络错误，无法应用修改");
    } finally {
      setApplying(false);
    }
  };

  const conversation = [...edits].reverse();

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <label className="label mb-1.5 block" htmlFor="writing-edit-instruction">
            用对话优化这篇文章
          </label>
          <textarea
            id="writing-edit-instruction"
            className="input min-h-16 w-full resize-y"
            placeholder="例如：开头换成一个真实开发场景；补充一张架构示意图；把对比表压到三行。"
            maxLength={MAX_INSTRUCTION}
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            disabled={polling}
          />
          <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
            <span>AI 会返回完整新稿，先预览再决定是否应用；允许联网查证。</span>
            <span className="tabular-nums">
              {instruction.length} / {MAX_INSTRUCTION}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" onClick={send} disabled={!canSend}>
          <Send size={13} />
          {sending ? "提交中…" : polling ? "AI 修改中…" : "发送修改要求"}
        </button>
        {polling ? (
          <span className="flex items-center gap-1 text-[11px] text-accent">
            <Loader2 size={11} className="animate-spin" />
            正在重新组织文章…
          </span>
        ) : null}
      </div>

      {error ? <p className="text-xs text-danger">{error}</p> : null}
      {notice ? <p className="text-[11px] text-success">{notice}</p> : null}

      {preview ? (
        <div className="rounded-lg border border-accent/35 bg-accent-soft/40 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-accent">
              <Sparkles size={12} />
              改动预览
            </span>
            <button
              type="button"
              className="btn p-1"
              onClick={() => setPreview(null)}
              aria-label="关闭预览"
            >
              <X size={12} />
            </button>
          </div>
          {preview.summary ? <p className="mt-1 text-xs text-muted">{preview.summary}</p> : null}
          <p className="mt-2 text-sm font-medium">{preview.draft.title}</p>
          <p className="text-xs text-muted">{preview.draft.dek}</p>
          <details className="mt-2">
            <summary className="cursor-pointer text-[11px] text-accent">
              查看完整新稿（{preview.draft.contentMd.length} 字符）
            </summary>
            <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-surface p-2 text-[11px] leading-relaxed">
              {preview.draft.contentMd}
            </pre>
          </details>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              className="btn btn-primary px-2 py-1 text-[11px]"
              onClick={applyPreview}
              disabled={applying}
            >
              <Check size={12} />
              {applying ? "应用中…" : "应用到草稿"}
            </button>
            <span className="text-[10px] text-muted">应用后不会自动保存，需手动保存文章。</span>
          </div>
        </div>
      ) : null}

      {conversation.length > 0 ? (
        <ol className="space-y-2">
          {conversation.map((edit) => (
            <li key={edit.id} className="rounded-lg border border-line p-2.5">
              <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted">
                <span
                  className={
                    edit.status === "failed"
                      ? "text-danger"
                      : edit.status === "success"
                        ? "text-success"
                        : "text-accent"
                  }
                >
                  {STATUS_LABELS[edit.status]}
                </span>
                {edit.appliedAt ? <span className="text-success">已应用</span> : null}
                <span className="tabular-nums">
                  {edit.createdAt.slice(0, 16).replace("T", " ")}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-xs">{edit.instruction}</p>
              {edit.summary ? (
                <p className="mt-1 text-[11px] text-muted">改动说明：{edit.summary}</p>
              ) : null}
              {edit.error ? <p className="mt-1 text-[11px] text-danger">{edit.error}</p> : null}
              {edit.status === "success" ? (
                <button
                  type="button"
                  className="btn mt-1.5 px-2 py-1 text-[11px]"
                  onClick={() => void openPreview(edit.id)}
                  disabled={loadingPreview === edit.id}
                >
                  <Eye size={11} />
                  {loadingPreview === edit.id ? "读取中…" : "查看改动"}
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-[11px] text-muted">
          还没有 AI 编辑对话。每次修改都会完整记录在这里，便于续接。
        </p>
      )}
    </div>
  );
}
