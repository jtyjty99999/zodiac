import { after } from "next/server";
import { getDb } from "@/lib/db/client";
import { isLocalEngineEnabled } from "@/lib/explore/engineSettings";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { guardMutation, readJsonBody } from "@/lib/http/routeHelpers";
import { beginTrendScan, runTrendScan, TrendScanBusyError } from "@/lib/trends/run";
import { trendScanSchema } from "@/lib/validation/schemas";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = guardMutation(request, "trends-scan", 4);
  if (blocked) return blocked;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = trendScanSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(
      "扫描参数无效",
      422,
      parsed.error.issues.map((issue) => issue.message),
    );
  }

  if (!isLocalEngineEnabled("claude-code")) {
    return apiError("趋势雷达需要本地 Claude Code，且未被环境变量禁用", 503);
  }

  try {
    const db = getDb();
    const report = beginTrendScan(db, parsed.data.windowDays);

    // after() keeps the background scan alive past the 202 response.
    after(async () => {
      try {
        await runTrendScan(db, report.id);
      } catch (error) {
        console.error(
          `[zodiac] trend scan ${report.id} failed:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    });

    return apiOk({ report }, undefined, 202);
  } catch (error) {
    if (error instanceof TrendScanBusyError) return apiError(error.message, 409);
    return serverError(error);
  }
}
