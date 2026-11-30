"use client";

import { Eye, Pencil, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import ArticleMarkdown from "@/components/ArticleMarkdown";
import WritingEditPanel from "@/components/WritingEditPanel";
import WritingSocialPanel from "@/components/WritingSocialPanel";
import { sanitizeExternalUrl } from "@/lib/http/urlSafety";
import type { Writing, WritingDraft, WritingEdit, WritingSource } from "@/lib/types";

interface SavePayload {
  success: boolean;
  error?: string | null;
  data?: { writing?: Writing };
}

function threadToText(thread: string[]): string {
  return thread.join("\n");
}

function textToThread(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function snapshot(
  title: string,
  dek: string,
  contentMd: string,
  summary: string,
  threadText: string,
  sources: WritingSource[],
): string {
  return JSON.stringify({ title, dek, contentMd, summary, threadText, sources });
}

export default function WritingWorkspace({
  writing,
  initialEdits,
}: {
  writing: Writing;
  initialEdits: WritingEdit[];
}) {
  const router = useRouter();
  const [title, setTitle] = useState(writing.title ?? writing.topic);
  const [dek, setDek] = useState(writing.dek ?? "");
  const [contentMd, setContentMd] = useState(writing.contentMd ?? "");
  const [summary, setSummary] = useState(writing.social?.summary ?? "");
  const [threadText, setThreadText] = useState(threadToText(writing.social?.thread ?? []));
  const [sources, setSources] = useState<WritingSource[]>(writing.sources);
  const [baseline, setBaseline] = useState(
    snapshot(title, dek, contentMd, summary, threadText, writing.sources),
  );
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const current = snapshot(title, dek, contentMd, summary, threadText, sources);
  const dirty = current !== baseline;
  const social = { summary, thread: textToThread(threadText) };

  const applyDraft = (draft: WritingDraft) => {
    setTitle(draft.title);
    setDek(draft.dek);
    setContentMd(draft.contentMd);
    setSummary(draft.social.summary);
    setThreadText(threadToText(draft.social.thread));
    setSources(draft.sources);
    setMode("edit");
    setNotice("已把 AI 新稿放进编辑器草稿，尚未保存。");
  };

  const save = async () => {
    if (saving) return;
    if (!title.trim() || contentMd.trim().length < 400) {
      setError("标题不能为空，正文至少 400 个字符。");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/writings/${writing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          dek: dek.trim(),
          contentMd,
          social,
          sources,
        }),
      });
      const payload = (await response.json()) as SavePayload;
      if (!response.ok || !payload.success) {
        setError(payload.error ?? "保存失败");
        return;
      }
      setBaseline(current);
      setNotice("已保存。");
      router.refresh();
    } catch {
      setError("网络错误，无法保存文章");
    } finally {
      setSaving(false);
    }
  };

  const safeSources = sources.flatMap((source) => {
    const url = sanitizeExternalUrl(source.url);
    return url ? [{ title: source.title, url }] : [];
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-line p-0.5">
          <button
            type="button"
            className={`btn px-2.5 py-1 text-[11px] ${mode === "preview" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setMode("preview")}
          >
            <Eye size={12} />
            预览
          </button>
          <button
            type="button"
            className={`btn px-2.5 py-1 text-[11px] ${mode === "edit" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setMode("edit")}
          >
            <Pencil size={12} />
            编辑
          </button>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={save}
          disabled={saving || !dirty}
        >
          <Save size={13} />
          {saving ? "保存中…" : "保存文章"}
        </button>
        <span className="text-[11px] text-muted">
          {dirty ? "有未保存修改" : "已保存"} · {contentMd.length} 字符
        </span>
      </div>

      {error ? <p className="text-xs text-danger">{error}</p> : null}
      {notice ? <p className="text-[11px] text-success">{notice}</p> : null}

      {mode === "preview" ? (
        <article>
          <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
          {dek ? <p className="mt-1 text-sm text-muted">{dek}</p> : null}
          <div className="mt-4">
            <ArticleMarkdown content={contentMd} />
          </div>
        </article>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <label className="label mb-1 block" htmlFor="writing-title">
                标题
              </label>
              <input
                id="writing-title"
                className="input w-full"
                value={title}
                maxLength={120}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div>
              <label className="label mb-1 block" htmlFor="writing-dek">
                导语
              </label>
              <textarea
                id="writing-dek"
                className="input min-h-14 w-full resize-y"
                value={dek}
                maxLength={300}
                onChange={(event) => setDek(event.target.value)}
              />
            </div>
            <div>
              <label className="label mb-1 block" htmlFor="writing-content">
                正文（Markdown）
              </label>
              <textarea
                id="writing-content"
                className="input min-h-96 w-full resize-y font-mono text-[11px] leading-relaxed"
                value={contentMd}
                spellCheck={false}
                onChange={(event) => setContentMd(event.target.value)}
              />
            </div>
            <div>
              <label className="label mb-1 block" htmlFor="writing-summary">
                社交摘要
              </label>
              <textarea
                id="writing-summary"
                className="input min-h-16 w-full resize-y"
                value={summary}
                maxLength={500}
                onChange={(event) => setSummary(event.target.value)}
              />
            </div>
            <div>
              <label className="label mb-1 block" htmlFor="writing-thread">
                Thread（每行一条）
              </label>
              <textarea
                id="writing-thread"
                className="input min-h-32 w-full resize-y"
                value={threadText}
                onChange={(event) => setThreadText(event.target.value)}
              />
            </div>
          </div>
          <div className="min-w-0">
            <div className="sticky top-4 max-h-[75vh] overflow-y-auto rounded-lg border border-line bg-surface p-4">
              <h3 className="text-base font-semibold">{title || "（无标题）"}</h3>
              {dek ? <p className="mt-1 text-xs text-muted">{dek}</p> : null}
              <div className="mt-3">
                <ArticleMarkdown content={contentMd} />
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card p-4">
          <h3 className="mb-3 text-sm font-semibold">社交发布文案</h3>
          <WritingSocialPanel social={social} />
        </div>
        <div className="card p-4">
          <h3 className="mb-3 text-sm font-semibold">来源</h3>
          {safeSources.length === 0 ? (
            <p className="text-xs text-muted">没有可展示的来源链接。</p>
          ) : (
            <ul className="space-y-1.5">
              {safeSources.map((source) => (
                <li key={source.url} className="text-xs">
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent hover:underline"
                  >
                    {source.title}
                  </a>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[10px] text-muted">
            图片与外部链接来自 AI 检索；发布前请自行核实事实与图片版权。
          </p>
          <details className="mt-3 rounded-md border border-line">
            <summary className="cursor-pointer px-2 py-1.5 text-[11px] text-muted">
              生成时使用的风格提示词快照
            </summary>
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap border-t border-line p-2 text-[10px] leading-relaxed text-muted">
              {writing.promptSnapshot}
            </pre>
          </details>
        </div>
      </div>

      <div className="card p-4">
        <h3 className="mb-3 text-sm font-semibold">AI 编辑</h3>
        <WritingEditPanel
          writingId={writing.id}
          initialEdits={initialEdits}
          onApplyDraft={applyDraft}
        />
      </div>
    </div>
  );
}
