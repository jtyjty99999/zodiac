import { getDb } from "@/lib/db/client";
import {
  deleteWriting,
  failStaleWritings,
  getWriting,
  updateWritingContent,
} from "@/lib/db/repositories/writings";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { guardMutation, parseId, readJsonBody } from "@/lib/http/routeHelpers";
import { writingPatchSchema } from "@/lib/validation/schemas";
import { normalizeSources, sanitizeMermaidBlocks } from "@/lib/writings/prompt";
import { activeWritingIds } from "@/lib/writings/run";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的文章 ID", 400);

  try {
    const db = getDb();
    failStaleWritings(db, activeWritingIds());
    const writing = getWriting(db, id);
    if (!writing) return apiError("文章不存在", 404);
    return apiOk({ writing });
  } catch (error) {
    return serverError(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  const blocked = guardMutation(request, "writings-save", 60);
  if (blocked) return blocked;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的文章 ID", 400);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = writingPatchSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(
      "文章内容无效",
      422,
      parsed.error.issues.map((issue) => issue.message),
    );
  }

  try {
    const db = getDb();
    const writing = getWriting(db, id);
    if (!writing) return apiError("文章不存在", 404);
    if (writing.status === "running") return apiError("文章正在生成中，暂时无法编辑", 409);
    if (writing.status !== "success") return apiError("文章生成失败，无法编辑", 409);

    const contentMd = parsed.data.contentMd ?? writing.contentMd ?? "";
    if (!contentMd) return apiError("文章正文为空", 422);

    const updated = updateWritingContent(db, id, {
      title: parsed.data.title ?? writing.title ?? "",
      dek: parsed.data.dek ?? writing.dek ?? "",
      contentMd: sanitizeMermaidBlocks(contentMd),
      social: parsed.data.social ?? writing.social ?? { summary: "", thread: [] },
      sources: parsed.data.sources ? normalizeSources(parsed.data.sources) : undefined,
    });
    if (!updated) return apiError("文章状态已变化，请刷新后重试", 409);

    const saved = getWriting(db, id);
    return apiOk({ writing: saved });
  } catch (error) {
    return serverError(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const blocked = guardMutation(request, "writings-delete", 20);
  if (blocked) return blocked;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (!id) return apiError("无效的文章 ID", 400);

  try {
    const db = getDb();
    const writing = getWriting(db, id);
    if (!writing) return apiError("文章不存在", 404);
    if (writing.status === "running" || activeWritingIds().includes(id)) {
      return apiError("文章正在生成中，暂时无法删除", 409);
    }
    const deleted = deleteWriting(db, id);
    if (!deleted) return apiError("文章正在生成中，暂时无法删除", 409);
    return apiOk({ deleted: true });
  } catch (error) {
    return serverError(error);
  }
}
