import { parseGithubRepo } from "../git/releases";
import { isSafeRepoPath } from "../git/search";
import { extractCitations, MAX_OVERVIEW_CITATIONS } from "./prompt";

const SHA_PATTERN = /^[0-9a-f]{40}$/;
const TOKEN_PATTERN = /\[\[([^\n]+?):(\d{1,7})\]\]/g;
const BACKTICKED_TOKEN = /`(\[\[[^`\n]+\]\])`/g;

export interface LinkifyOptions {
  repoUrl: string;
  /** Full commit SHA the overview was generated from. */
  rev: string;
  /** Reads a repository file at `rev`; `readBlob(dir, rev, path)` in production. */
  read: (path: string) => Promise<string | null>;
  maxCitations?: number;
}

export interface LinkifyResult {
  markdown: string;
  /** Verified `path:line` citations in first-appearance order. */
  evidence: string[];
  linked: number;
  dropped: number;
}

export function githubRepoHomeUrl(repoUrl: string): string | null {
  const repo = parseGithubRepo(repoUrl);
  return repo ? `https://github.com/${repo.owner}/${repo.repo}` : null;
}

export function githubBlobUrl(
  repoUrl: string,
  rev: string,
  path: string,
  line: number,
): string | null {
  if (!SHA_PATTERN.test(rev)) return null;
  if (!isSafeRepoPath(path)) return null;
  if (!Number.isInteger(line) || line < 1) return null;
  const repo = parseGithubRepo(repoUrl);
  if (!repo) return null;
  const encoded = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `https://github.com/${repo.owner}/${repo.repo}/blob/${rev}/${encoded}#L${line}`;
}

function escapeLinkLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

/**
 * Replaces `[[path:line]]` tokens with GitHub blob links. Tokens are kept only
 * when the file and line really exist at `rev`; everything else degrades to a
 * readable code span so the text never contains a dead link.
 */
export async function linkifyCitations(
  markdown: string,
  options: LinkifyOptions,
): Promise<LinkifyResult> {
  const normalized = markdown.replace(BACKTICKED_TOKEN, "$1");
  const citations = extractCitations(normalized);
  const maxCitations = options.maxCitations ?? MAX_OVERVIEW_CITATIONS;
  const repo = parseGithubRepo(options.repoUrl);
  const canLink = repo !== null && SHA_PATTERN.test(options.rev);

  const verified = new Map<string, string>();
  const evidence: string[] = [];

  if (canLink) {
    for (const citation of citations.slice(0, maxCitations)) {
      const url = githubBlobUrl(options.repoUrl, options.rev, citation.path, citation.line);
      if (!url) continue;
      let blob: string | null = null;
      try {
        blob = await options.read(citation.path);
      } catch {
        blob = null;
      }
      if (blob === null) continue;
      if (citation.line > blob.split("\n").length) continue;
      const key = `${citation.path}:${citation.line}`;
      if (verified.has(key)) continue;
      verified.set(key, url);
      evidence.push(key);
    }
  }

  let linked = 0;
  const result = normalized.replace(TOKEN_PATTERN, (_match, rawPath: string, rawLine: string) => {
    const path = rawPath.trim();
    const line = Number.parseInt(rawLine, 10);
    const url = verified.get(`${path}:${line}`);
    if (!url) return `\`${path}:${line}\``;
    linked += 1;
    return `[${escapeLinkLabel(path)}:${line}](${url})`;
  });

  return {
    markdown: result,
    evidence,
    linked,
    dropped: citations.length - verified.size,
  };
}
