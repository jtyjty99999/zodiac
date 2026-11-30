import { after } from "next/server";
import { getDb } from "@/lib/db/client";
import {
  failStaleWritingEdits,
  getWriting,
  listWritingEdits,
} from "@/lib/db/repositories/writings";
import { isLocalEngineEnabled } from "@/lib/explore/engineSettings";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { guardMutation, parseId, readJsonBody } from "@/lib/http/routeHelpers";
import { writingEditSchema } from "@/lib/validation/schemas";
import {
  activeWritingEditIds,
  beginWritingEdit,
  runWritingEdit,
  WritingEditBusyError,
  WritingNotFoundError,
  WritingNotReadyError,
} from "@/lib/writings/run";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的文章 ID", 400);

  try {
    const db = getDb();
    failStaleWritingEdits(db, activeWritingEditIds());
    const writing = getWriting(db, id);
    if (!writing) return apiError("文章不存在", 404);
    return apiOk({ edits: listWritingEdits(db, id) });
  } catch (error) {
    return serverError(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  const blocked = guardMutation(request, "writings-edit", 20);
  if (blocked) return blocked;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的文章 ID", 400);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = writingEditSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(
      "修改要求无效",
      422,
      parsed.error.issues.map((issue) => issue.message),
    );
  }

  if (!isLocalEngineEnabled("claude-code")) {
    return apiError("AI 编辑需要本地 Claude Code，且未被环境变量禁用", 503);
  }

  try {
    const db = getDb();
    const edit = beginWritingEdit(db, { writingId: id, instruction: parsed.data.instruction });

    after(async () => {
      try {
        await runWritingEdit(db, edit.id);
      } catch (error) {
        console.error(
          `[zodiac] writing edit ${edit.id} failed:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    });

    return apiOk({ edit }, undefined, 202);
  } catch (error) {
    if (error instanceof WritingNotFoundError) return apiError(error.message, 404);
    if (error instanceof WritingEditBusyError || error instanceof WritingNotReadyError) {
      return apiError(error.message, 409);
    }
    return serverError(error);
  }
}
