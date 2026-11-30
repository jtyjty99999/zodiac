"use client";

import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { HarnessOverviewStatus } from "@/lib/types";

const POLL_INTERVAL_MS = 2_000;
const ERROR_RETRY_MS = 5_000;
const POLL_LIMIT_MS = 10 * 60_000;

interface OverviewPayload {
  success: boolean;
  data?: {
    overview?: { status: HarnessOverviewStatus; error?: string | null } | null;
  };
  error?: string | null;
}

interface HarnessOverviewButtonProps {
  harnessId: number;
  hasOverview: boolean;
  /** True when a generation started within the stale window (page refresh). */
  initialRunning?: boolean;
}

/**
 * Starts one harness's overview generation and polls until it finishes. The
 * result is stored by the server, so the page refreshes when it lands. A
 * previous text stays visible while regenerating.
 */
export default function HarnessOverviewButton({
  harnessId,
  hasOverview,
  initialRunning = false,
}: HarnessOverviewButtonProps) {
  const router = useRouter();
  const [running, setRunning] = useState(initialRunning);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!running) return;
    const stopped = { current: false };
    const deadline = Date.now() + POLL_LIMIT_MS;
    let timer: ReturnType<typeof setTimeout> | null = null;

    function schedule(delayMs: number) {
      if (stopped.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void tick();
      }, delayMs);
    }

    async function tick() {
      if (stopped.current) return;
      if (Date.now() > deadline) {
        setRunning(false);
        setError("生成超时，请刷新页面查看结果");
        return;
      }
      try {
        const response = await fetch(`/api/harnesses/${harnessId}/overview`, {
          cache: "no-store",
        });
        const payload = (await response.json()) as OverviewPayload;
        if (!response.ok || !payload.success) {
          setError(payload.error ?? "无法获取生成状态");
          schedule(ERROR_RETRY_MS);
          return;
        }
        const overview = payload.data?.overview;
        if (overview?.status === "running") {
          schedule(POLL_INTERVAL_MS);
          return;
        }
        setRunning(false);
        if (overview?.status === "failed") {
          setError(overview.error ?? "生成概览失败");
        }
        router.refresh();
      } catch {
        setError("网络错误，正在重试…");
        schedule(ERROR_RETRY_MS);
      }
    }

    schedule(POLL_INTERVAL_MS);

    return () => {
      stopped.current = true;
      if (timer) clearTimeout(timer);
    };
  }, [running, harnessId, router]);

  async function start() {
    setError(null);
    try {
      const response = await fetch(`/api/harnesses/${harnessId}/overview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const payload = (await response.json()) as OverviewPayload;
      if (!response.ok || !payload.success) {
        setError(payload.error ?? "生成请求失败");
        return;
      }
      setRunning(true);
    } catch {
      setError("网络错误，请稍后重试");
    }
  }

  const label = running ? "生成中…" : hasOverview ? "重新生成" : "生成概览";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn" onClick={start} disabled={running}>
        {running ? (
          <Loader2 size={14} className="animate-spin" />
        ) : hasOverview ? (
          <RefreshCw size={14} />
        ) : (
          <Sparkles size={14} />
        )}
        {label}
      </button>
      {running ? (
        <span className="text-[11px] text-muted">正在阅读代码快照并撰写，通常需要 1–3 分钟。</span>
      ) : null}
      {error ? <span className="text-[11px] text-danger">{error}</span> : null}
    </div>
  );
}
