import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/repositories/settings";
import { DEFAULT_WRITING_PROMPT, WRITING_PROMPT_MAX_CHARS } from "./prompt";

const SETTING_KEY = "writingPrompt";

/** The editable style prompt; falls back to the built-in default. */
export function getWritingPrompt(db: Db): string {
  const stored = getSetting(db, SETTING_KEY)?.trim() ?? "";
  if (stored.length < 50) return DEFAULT_WRITING_PROMPT;
  return stored.slice(0, WRITING_PROMPT_MAX_CHARS);
}

export function saveWritingPrompt(db: Db, prompt: string): string {
  const value = prompt.trim().slice(0, WRITING_PROMPT_MAX_CHARS);
  setSetting(db, SETTING_KEY, value);
  return value;
}
