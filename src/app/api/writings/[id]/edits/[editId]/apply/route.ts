import { getDb } from "@/lib/db/client";
import {
  getWriting,
  getWritingEditForWriting,
  markWritingEditApplied,
} from "@/lib/db/repositories/writings";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { guardMutation, parseId } from "@/lib/http/routeHelpers";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; editId: string }> };

/**
 * Marks an AI edit as applied to the editor draft. The article itself is saved
 * through PATCH once the user decides to keep the draft, so this is idempotent
 * and never touches article content.
 */
export async function POST(request: Request, { params }: Params) {
  const blocked = guardMutation(request, "writings-apply", 60);
  if (blocked) return blocked;

  const { id: rawId, editId: rawEditId } = await params;
  const id = parseId(rawId);
  const editId = parseId(rawEditId);
  if (!id || !editId) return apiError("无效的编辑 ID", 400);

  try {
    const db = getDb();
    const writing = getWriting(db, id);
    if (!writing) return apiError("文章不存在", 404);

    const edit = getWritingEditForWriting(db, id, editId);
    if (!edit) return apiError("编辑记录不存在", 404);
    if (edit.status !== "success" || !edit.result) {
      return apiError("这次 AI 编辑没有可用结果", 409);
    }

    markWritingEditApplied(db, id, editId);
    return apiOk({ applied: true, edit: getWritingEditForWriting(db, id, editId) });
  } catch (error) {
    return serverError(error);
  }
}
