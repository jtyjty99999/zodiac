"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { WritingStatus } from "@/lib/types";

const POLL_INTERVAL_MS = 2500;
const ERROR_RETRY_MS = 5000;

interface StatusPayload {
  success: boolean;
  data?: { writing?: { status: WritingStatus; error: string | null } };
}

export default function WritingLive({ writingId }: { writingId: number }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let stopped = false;

    function schedule(delayMs: number) {
      if (stopped) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void tick(), delayMs);
    }

    async function tick() {
      if (stopped) return;
      try {
        const response = await fetch(`/api/writings/${writingId}`, { cache: "no-store" });
        const payload = (await response.json()) as StatusPayload;
        const current = payload.data?.writing;
        if (!response.ok || !payload.success || !current) {
          schedule(ERROR_RETRY_MS);
          return;
        }
        if (current.status === "running") {
          schedule(POLL_INTERVAL_MS);
          return;
        }
        router.refresh();
      } catch {
        schedule(ERROR_RETRY_MS);
      }
    }

    schedule(POLL_INTERVAL_MS);

    return () => {
      stopped = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [writingId, router]);

  return (
    <div className="flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-accent">
      <Loader2 size={13} className="animate-spin" />
      AI 正在复用证据、联网检索资料并撰写文章，通常需要 2–5 分钟；可以离开页面，稍后回来继续查看。
    </div>
  );
}
