"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

interface DeletePayload {
  success: boolean;
  error?: string | null;
}

export default function WritingActions({ writingId }: { writingId: number }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (deleting) return;
    if (!window.confirm("删除这篇文章及其 AI 编辑对话？此操作不可恢复。")) return;
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch(`/api/writings/${writingId}`, { method: "DELETE" });
      const payload = (await response.json()) as DeletePayload;
      if (!response.ok || !payload.success) {
        setError(payload.error ?? "删除失败");
        return;
      }
      router.push("/writings");
      router.refresh();
    } catch {
      setError("网络错误，无法删除文章");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <span className="flex items-center gap-2">
      {error ? <span className="text-[11px] text-danger">{error}</span> : null}
      <button
        type="button"
        className="btn px-2 py-1 text-[11px] text-danger"
        onClick={remove}
        disabled={deleting}
      >
        <Trash2 size={13} />
        {deleting ? "删除中…" : "删除"}
      </button>
    </span>
  );
}
