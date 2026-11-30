import { getDb } from "@/lib/db/client";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { guardMutation, parseId, readJsonBody } from "@/lib/http/routeHelpers";
import {
  TrendItemNotFoundError,
  TrendItemNotTrackableError,
  TrendReportNotFinishedError,
  TrendReportNotFoundError,
  trackTrendItem,
} from "@/lib/trends/track";
import { trendTrackSchema } from "@/lib/validation/schemas";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const blocked = guardMutation(request, "trends-track", 30);
  if (blocked) return blocked;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的报告 ID", 400);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = trendTrackSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(
      "跟踪参数无效",
      422,
      parsed.error.issues.map((issue) => issue.message),
    );
  }

  try {
    const result = trackTrendItem(getDb(), id, parsed.data.key);
    return apiOk(result, undefined, result.created ? 201 : 200);
  } catch (error) {
    if (error instanceof TrendReportNotFoundError) return apiError(error.message, 404);
    if (error instanceof TrendReportNotFinishedError) return apiError(error.message, 409);
    if (error instanceof TrendItemNotFoundError) return apiError(error.message, 422);
    if (error instanceof TrendItemNotTrackableError) return apiError(error.message, 422);
    return serverError(error);
  }
}
