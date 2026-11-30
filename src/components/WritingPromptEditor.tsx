"use client";

import { RotateCcw, Save } from "lucide-react";
import { useState } from "react";

const MIN_PROMPT_LENGTH = 100;

interface SavePayload {
  success: boolean;
  error?: string | null;
  data?: { prompt?: string };
}

export default function WritingPromptEditor({
  initialPrompt,
  defaultPrompt,
}: {
  initialPrompt: string;
  defaultPrompt: string;
}) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const trimmed = prompt.trim();
  const disabled = saving || trimmed.length < MIN_PROMPT_LENGTH;

  const save = async () => {
    if (disabled) return;
    setSaving(true);
    setStatus(null);
    try {
      const response = await fetch("/api/writings/prompt", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: trimmed }),
      });
      const payload = (await response.json()) as SavePayload;
      if (!response.ok || !payload.success) {
        setStatus({ kind: "error", message: payload.error ?? "保存失败" });
        return;
      }
      if (payload.data?.prompt) setPrompt(payload.data.prompt);
      setStatus({ kind: "ok", message: "已保存，将用于之后新建的文章。" });
    } catch {
      setStatus({ kind: "error", message: "网络错误，无法保存提示词" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="rounded-lg border border-line">
      <summary className="cursor-pointer px-3 py-2.5 text-xs font-medium">
        写作提示词（风格与结构，可编辑）
      </summary>
      <div className="space-y-3 border-t border-line px-3 py-3">
        <p className="text-[11px] text-muted">
          只影响之后新建的文章；已有文章保留生成时的快照。事实与安全规则由服务端固定，不被此提示词覆盖。
        </p>
        <textarea
          className="input min-h-72 w-full resize-y font-mono text-[11px] leading-relaxed"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          spellCheck={false}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={save} disabled={disabled}>
            <Save size={13} />
            {saving ? "保存中…" : "保存提示词"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setPrompt(defaultPrompt);
              setStatus(null);
            }}
          >
            <RotateCcw size={13} />
            恢复默认（需保存）
          </button>
          <span className="text-[11px] tabular-nums text-muted">{prompt.length} 字符</span>
          {status ? (
            <span
              className={`text-[11px] ${status.kind === "ok" ? "text-success" : "text-danger"}`}
            >
              {status.message}
            </span>
          ) : null}
        </div>
      </div>
    </details>
  );
}
