"use client";

import { Loader2, Radar } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { TrendReportStatus, TrendWindowDays } from "@/lib/types";

const WINDOWS: TrendWindowDays[] = [3, 7, 14];
const POLL_INTERVAL_MS = 2_000;
const ERROR_RETRY_MS = 5_000;
const POLL_LIMIT_MS = 15 * 60_000;

interface TrendPayload {
  success: boolean;
  data?: {
    report?: { id: number; status: TrendReportStatus; error?: string | null } | null;
  };
  error?: string | null;
}

interface TrendScanBarProps {
  initialWindowDays: TrendWindowDays;
  /** A running report seen by the server; polling resumes after a refresh. */
  runningReportId: number | null;
  hasReports: boolean;
  disabled: boolean;
}

export default function TrendScanBar({
  initialWindowDays,
  runningReportId,
  hasReports,
  disabled,
}: TrendScanBarProps) {
  const router = useRouter();
  const [windowDays, setWindowDays] = useState<TrendWindowDays>(initialWindowDays);
  const [runningId, setRunningId] = useState<number | null>(runningReportId);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRunningId(runningReportId);
  }, [runningReportId]);

  useEffect(() => {
    if (runningId === null) return;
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
        setRunningId(null);
        setError("扫描超时，请刷新页面查看结果");
        return;
      }
      try {
        const response = await fetch(`/api/trends/${runningId}`, { cache: "no-store" });
        const payload = (await response.json()) as TrendPayload;
        if (!response.ok || !payload.success) {
          setError(payload.error ?? "无法获取扫描状态");
          schedule(ERROR_RETRY_MS);
          return;
        }
        const report = payload.data?.report;
        if (report?.status === "running") {
          schedule(POLL_INTERVAL_MS);
          return;
        }
        setRunningId(null);
        if (!report) {
          setError("扫描报告不存在");
          return;
        }
        router.push(`/trends?report=${report.id}`);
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
  }, [runningId, router]);

  async function start() {
    setError(null);
    setStarting(true);
    try {
      const response = await fetch("/api/trends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ windowDays }),
      });
      const payload = (await response.json()) as TrendPayload;
      if (!response.ok || !payload.success) {
        setError(payload.error ?? "扫描请求失败");
        return;
      }
      const report = payload.data?.report;
      if (!report) {
        setError("扫描请求失败");
        return;
      }
      setRunningId(report.id);
    } catch {
      setError("网络错误，请稍后重试");
    } finally {
      setStarting(false);
    }
  }

  const running = runningId !== null;
  const busy = running || starting;

  return (
    <div className="card mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">扫描窗口</span>
        <div className="flex gap-1">
          {WINDOWS.map((days) => (
            <button
              key={days}
              type="button"
              className={`btn px-3 py-1 text-xs ${windowDays === days ? "btn-primary" : ""}`}
              onClick={() => setWindowDays(days)}
              disabled={busy}
              aria-pressed={windowDays === days}
            >
              近 {days} 天
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-primary"
          onClick={start}
          disabled={disabled || busy}
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Radar size={14} />}
          {running ? "扫描中…" : hasReports ? "重新扫描" : "开始扫描"}
        </button>
        {running ? (
          <span className="text-[11px] text-muted">
            正在检索公开讨论，通常需要 3–7 分钟；可以离开页面，稍后再看。
          </span>
        ) : null}
        {disabled ? (
          <span className="text-[11px] text-warning">
            本地 Claude Code 已被禁用（ZODIAC_LOCAL_CLAUDE / ZODIAC_LOCAL_ENGINE），无法扫描。
          </span>
        ) : null}
        {!disabled && !running && error ? (
          <span className="text-[11px] text-danger">{error}</span>
        ) : null}
      </div>
    </div>
  );
}
