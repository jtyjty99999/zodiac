import { after } from "next/server";
import { getDb } from "@/lib/db/client";
import { getHarnessById } from "@/lib/db/repositories/harnesses";
import { getHarnessOverview } from "@/lib/db/repositories/harnessOverviews";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { guardMutation, parseId } from "@/lib/http/routeHelpers";
import {
  beginHarnessOverview,
  HarnessOverviewBusyError,
  HarnessOverviewNotFoundError,
  runHarnessOverview,
} from "@/lib/overview/run";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const blocked = guardMutation(request, "harness-overview", 10);
  if (blocked) return blocked;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的 Harness ID", 400);

  try {
    const db = getDb();
    const overview = beginHarnessOverview(db, id);

    // after() keeps the background generation alive past the 202 response.
    after(async () => {
      try {
        await runHarnessOverview(db, id);
      } catch (error) {
        console.error(
          `[zodiac] harness overview ${id} failed:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    });

    return apiOk({ overview }, undefined, 202);
  } catch (error) {
    if (error instanceof HarnessOverviewNotFoundError) return apiError(error.message, 404);
    if (error instanceof HarnessOverviewBusyError) return apiError(error.message, 409);
    return serverError(error);
  }
}

export async function GET(_request: Request, { params }: Params) {
  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的 Harness ID", 400);

  try {
    const db = getDb();
    if (!getHarnessById(db, id)) return apiError("Harness 不存在", 404);
    return apiOk({ overview: getHarnessOverview(db, id) });
  } catch (error) {
    return serverError(error);
  }
}
