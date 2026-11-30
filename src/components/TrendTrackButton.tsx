"use client";

import { Check, Loader2, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

interface TrackPayload {
  success: boolean;
  data?: { harness?: { slug: string; name: string }; alreadyTracked?: boolean } | null;
  error?: string | null;
}

interface TrendTrackButtonProps {
  reportId: number;
  itemKey: string;
  alreadyTracked: boolean;
}

export default function TrendTrackButton({
  reportId,
  itemKey,
  alreadyTracked,
}: TrendTrackButtonProps) {
  const router = useRouter();
  const [tracked, setTracked] = useState(alreadyTracked);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function track() {
    setError(null);
    setLoading(true);
    try {
      const response = await fetch(`/api/trends/${reportId}/track`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: itemKey }),
      });
      const payload = (await response.json()) as TrackPayload;
      if (!response.ok || !payload.success) {
        setError(payload.error ?? "加入跟踪失败");
        return;
      }
      setTracked(true);
      router.refresh();
    } catch {
      setError("网络错误，请稍后重试");
    } finally {
      setLoading(false);
    }
  }

  if (tracked) {
    return (
      <Link href="/harnesses" className="btn btn-ghost px-2 py-1 text-xs" title="前往 Harness 管理">
        <Check size={13} className="text-success" />
        已跟踪
      </Link>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" className="btn px-2 py-1 text-xs" onClick={track} disabled={loading}>
        {loading ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
        {loading ? "加入中…" : "加入跟踪"}
      </button>
      {error ? <span className="text-[11px] text-danger">{error}</span> : null}
    </div>
  );
}
