"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import type { WritingSocial } from "@/lib/types";

function useCopy(): {
  copiedKey: string | null;
  copy: (key: string, text: string) => Promise<void>;
  failed: boolean;
} {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setFailed(false);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      setFailed(true);
    }
  };

  return { copiedKey, copy, failed };
}

export default function WritingSocialPanel({ social }: { social: WritingSocial }) {
  const { copiedKey, copy, failed } = useCopy();

  const copyAll = () =>
    void copy("all", [social.summary, ...social.thread].filter(Boolean).join("\n\n"));

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-line bg-surface-2/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-muted">社交摘要</span>
          <span className="text-[10px] tabular-nums text-muted">{social.summary.length} 字</span>
        </div>
        <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed">{social.summary}</p>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-muted">
            Thread（{social.thread.length} 条）
          </span>
          <button type="button" className="btn px-2 py-1 text-[11px]" onClick={copyAll}>
            {copiedKey === "all" ? <Check size={11} /> : <Copy size={11} />}
            {copiedKey === "all" ? "已复制" : "复制全部"}
          </button>
        </div>
        <ol className="space-y-2">
          {social.thread.map((post, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: thread posts are positional and never reordered
              key={`${index}:${post.slice(0, 24)}`}
              className="rounded-lg border border-line bg-surface p-2.5"
            >
              <div className="flex items-start gap-2">
                <span className="mt-0.5 font-mono text-[10px] text-muted">
                  {index + 1}/{social.thread.length}
                </span>
                <p className="min-w-0 flex-1 whitespace-pre-wrap text-xs leading-relaxed">{post}</p>
                <button
                  type="button"
                  className="btn p-1"
                  onClick={() => void copy(`post-${index}`, post)}
                  aria-label={`复制第 ${index + 1} 条`}
                >
                  {copiedKey === `post-${index}` ? <Check size={11} /> : <Copy size={11} />}
                </button>
              </div>
              <div className="mt-1 text-right text-[10px] tabular-nums text-muted">
                {post.length} 字
              </div>
            </li>
          ))}
        </ol>
      </div>

      {failed ? (
        <p className="text-[11px] text-warning">浏览器拒绝访问剪贴板，请手动选择复制。</p>
      ) : null}
      <p className="text-[10px] text-muted">字数为字符数，发布前请按目标平台实际限制调整。</p>
    </div>
  );
}
