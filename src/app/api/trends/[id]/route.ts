import { getDb } from "@/lib/db/client";
import { failStaleTrendReports, getTrendReport } from "@/lib/db/repositories/trendReports";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { parseId } from "@/lib/http/routeHelpers";
import { activeTrendReportIds } from "@/lib/trends/run";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的报告 ID", 400);

  try {
    const db = getDb();
    failStaleTrendReports(db, activeTrendReportIds());
    const report = getTrendReport(db, id);
    if (!report) return apiError("趋势报告不存在", 404);
    return apiOk({ report });
  } catch (error) {
    return serverError(error);
  }
}
