import { getDb } from "@/lib/db/client";
import { apiError, apiOk, serverError } from "@/lib/http/responses";
import { guardMutation, readJsonBody } from "@/lib/http/routeHelpers";
import { writingPromptSchema } from "@/lib/validation/schemas";
import { DEFAULT_WRITING_PROMPT } from "@/lib/writings/prompt";
import { getWritingPrompt, saveWritingPrompt } from "@/lib/writings/promptSetting";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    return apiOk({ prompt: getWritingPrompt(db), defaultPrompt: DEFAULT_WRITING_PROMPT });
  } catch (error) {
    return serverError(error);
  }
}

export async function PUT(request: Request) {
  const blocked = guardMutation(request, "writings-prompt", 20);
  if (blocked) return blocked;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = writingPromptSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(
      "写作提示词无效",
      422,
      parsed.error.issues.map((issue) => issue.message),
    );
  }

  try {
    const db = getDb();
    const prompt = saveWritingPrompt(db, parsed.data.prompt);
    return apiOk({ prompt });
  } catch (error) {
    return serverError(error);
  }
}
