import { after } from "next/server";
import { getDb } from "@/lib/db/client";
import { isLocalEngineEnabled } from "@/lib/explore/engineSettings";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { guardMutation, readJsonBody } from "@/lib/http/routeHelpers";
import { writingCreateSchema } from "@/lib/validation/schemas";
import {
  beginWriting,
  runWriting,
  SourceExplorationUnavailableError,
  WritingBusyError,
  WritingScopeError,
} from "@/lib/writings/run";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = guardMutation(request, "writings", 6);
  if (blocked) return blocked;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = writingCreateSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(
      "写作参数无效",
      422,
      parsed.error.issues.map((issue) => issue.message),
    );
  }

  if (!isLocalEngineEnabled("claude-code")) {
    return apiError("写作需要本地 Claude Code，且未被环境变量禁用", 503);
  }

  try {
    const db = getDb();
    const writing = beginWriting(db, {
      topic: parsed.data.topic,
      sourceExplorationId: parsed.data.sourceExplorationId ?? null,
      harnessIds: parsed.data.harnessIds ?? [],
      extraInstructions: parsed.data.extraInstructions ?? null,
    });

    // after() keeps the background writing alive past the 202 response.
    after(async () => {
      try {
        await runWriting(db, writing.id);
      } catch (error) {
        console.error(
          `[zodiac] writing ${writing.id} failed:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    });

    return apiOk({ writing }, undefined, 202);
  } catch (error) {
    if (error instanceof WritingBusyError) return apiError(error.message, 409);
    if (error instanceof SourceExplorationUnavailableError || error instanceof WritingScopeError) {
      return apiError(error.message, 422);
    }
    return serverError(error);
  }
}
