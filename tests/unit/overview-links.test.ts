import { describe, expect, test, vi } from "vitest";
import { githubBlobUrl, githubRepoHomeUrl, linkifyCitations } from "@/lib/overview/links";

const REV = "a".repeat(40);
const REPO = "https://github.com/openai/codex";

function reader(files: Record<string, string>) {
  return vi.fn(async (path: string) => files[path] ?? null);
}

describe("githubBlobUrl", () => {
  test("builds a blob URL at the exact commit", () => {
    expect(githubBlobUrl(REPO, REV, "src/core/loop.ts", 42)).toBe(
      `https://github.com/openai/codex/blob/${REV}/src/core/loop.ts#L42`,
    );
  });

  test("encodes every path segment but keeps the separators", () => {
    expect(githubBlobUrl(REPO, REV, "src/my file#1.ts", 3)).toBe(
      `https://github.com/openai/codex/blob/${REV}/src/my%20file%231.ts#L3`,
    );
  });

  test("accepts ssh repository URLs", () => {
    expect(githubBlobUrl("git@github.com:openai/codex.git", REV, "a.ts", 1)).toContain(
      "github.com/openai/codex/blob/",
    );
  });

  test("rejects non-GitHub, non-SHA and unsafe inputs", () => {
    expect(githubBlobUrl("https://gitlab.com/a/b", REV, "a.ts", 1)).toBeNull();
    expect(githubBlobUrl(REPO, "main", "a.ts", 1)).toBeNull();
    expect(githubBlobUrl(REPO, REV, "../secret", 1)).toBeNull();
    expect(githubBlobUrl(REPO, REV, "/etc/passwd", 1)).toBeNull();
    expect(githubBlobUrl(REPO, REV, "a.ts", 0)).toBeNull();
  });
});

describe("githubRepoHomeUrl", () => {
  test("normalizes https and ssh URLs to the repository home", () => {
    expect(githubRepoHomeUrl(REPO)).toBe("https://github.com/openai/codex");
    expect(githubRepoHomeUrl("git@github.com:openai/codex.git")).toBe(
      "https://github.com/openai/codex",
    );
    expect(githubRepoHomeUrl("https://gitlab.com/a/b")).toBeNull();
  });
});

describe("linkifyCitations", () => {
  test("links verified citations and records evidence once", async () => {
    const read = reader({ "src/a.ts": "one\ntwo\nthree" });
    const result = await linkifyCitations("A [[src/a.ts:2]] B [[src/a.ts:2]]", {
      repoUrl: REPO,
      rev: REV,
      read,
    });

    expect(result.markdown).toBe(
      `A [src/a.ts:2](https://github.com/openai/codex/blob/${REV}/src/a.ts#L2) B [src/a.ts:2](https://github.com/openai/codex/blob/${REV}/src/a.ts#L2)`,
    );
    expect(result.evidence).toEqual(["src/a.ts:2"]);
    expect(result.linked).toBe(2);
    expect(result.dropped).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("degrades a citation whose line is beyond the file", async () => {
    const result = await linkifyCitations("see [[src/a.ts:9]]", {
      repoUrl: REPO,
      rev: REV,
      read: reader({ "src/a.ts": "one\ntwo" }),
    });

    expect(result.markdown).toBe("see `src/a.ts:9`");
    expect(result.evidence).toEqual([]);
    expect(result.dropped).toBe(1);
  });

  test("degrades unreadable files, unsafe paths and reader failures", async () => {
    const read = vi.fn(async (path: string) => {
      if (path === "boom.ts") throw new Error("git failed");
      return null;
    });
    const result = await linkifyCitations("[[src/missing.ts:1]] [[../secret:1]] [[boom.ts:1]]", {
      repoUrl: REPO,
      rev: REV,
      read,
    });

    expect(result.markdown).toBe("`src/missing.ts:1` `../secret:1` `boom.ts:1`");
    expect(result.evidence).toEqual([]);
    expect(result.linked).toBe(0);
    // Unsafe paths are rejected before any read happens.
    expect(read).toHaveBeenCalledTimes(2);
  });

  test("stays plain when the repository or revision cannot be linked", async () => {
    const read = reader({ "a.ts": "x" });

    const gitlab = await linkifyCitations("[[a.ts:1]]", {
      repoUrl: "https://gitlab.com/a/b",
      rev: REV,
      read,
    });
    expect(gitlab.markdown).toBe("`a.ts:1`");
    expect(gitlab.linked).toBe(0);

    const branch = await linkifyCitations("[[a.ts:1]]", {
      repoUrl: REPO,
      rev: "main",
      read,
    });
    expect(branch.markdown).toBe("`a.ts:1`");
    expect(branch.linked).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  test("strips backticks the model may have wrapped around a token", async () => {
    const result = await linkifyCitations("`[[a.ts:1]]`", {
      repoUrl: REPO,
      rev: REV,
      read: reader({ "a.ts": "x" }),
    });

    expect(result.markdown).toContain("[a.ts:1](https://github.com/openai/codex/blob/");
    expect(result.markdown).not.toContain("`[[");
  });

  test("caps how many citations are verified", async () => {
    const read = reader({ "a.ts": "x", "b.ts": "y" });
    const result = await linkifyCitations("[[a.ts:1]] [[b.ts:1]]", {
      repoUrl: REPO,
      rev: REV,
      read,
      maxCitations: 1,
    });

    expect(result.markdown).toContain("[a.ts:1](");
    expect(result.markdown).toContain("`b.ts:1`");
    expect(result.evidence).toEqual(["a.ts:1"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("escapes link-label brackets from unusual file names", async () => {
    const result = await linkifyCitations("[[src/a[1].ts:1]]", {
      repoUrl: REPO,
      rev: REV,
      read: reader({ "src/a[1].ts": "x" }),
    });

    expect(result.markdown).toContain("[src/a\\[1\\].ts:1](");
  });
});
