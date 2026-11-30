import { getDb } from "@/lib/db/client";
import { getWritingEditForWriting } from "@/lib/db/repositories/writings";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { parseId } from "@/lib/http/routeHelpers";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; editId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { id: rawId, editId: rawEditId } = await params;
  const id = parseId(rawId);
  const editId = parseId(rawEditId);
  if (!id || !editId) return apiError("无效的编辑 ID", 400);

  try {
    const db = getDb();
    const edit = getWritingEditForWriting(db, id, editId);
    if (!edit) return apiError("编辑记录不存在", 404);
    return apiOk({ edit });
  } catch (error) {
    return serverError(error);
  }
}
