import { describe, expect, test } from "vitest";
import { describeGitFailure, mirrorFetchArgs } from "@/lib/git/mirror";

function killedError(): Error {
  return Object.assign(new Error("Command failed: git fetch"), {
    killed: true,
    signal: "SIGTERM",
  });
}

describe("describeGitFailure", () => {
  test("reports a timeout when the child was killed before printing stderr", () => {
    expect(describeGitFailure(killedError(), "", 180_000)).toBe("timed out after 180s");
  });

  test("prefers git's stderr for ordinary failures", () => {
    const error = Object.assign(new Error("Command failed: git fetch"), { code: 128 });
    expect(describeGitFailure(error, "fatal: repository not found\n", 180_000)).toBe(
      "fatal: repository not found",
    );
  });

  test("falls back to the error message when stderr is empty", () => {
    expect(describeGitFailure(new Error("spawn git ENOENT"), "   ", 180_000)).toBe(
      "spawn git ENOENT",
    );
  });

  test("rounds sub-second timeouts to whole seconds", () => {
    expect(describeGitFailure(killedError(), "", 1_500)).toBe("timed out after 2s");
  });
});

describe("mirrorFetchArgs", () => {
  test("fetches only the tracked branch instead of every remote tag", () => {
    // openai/codex has 3000+ tags; `--tags` makes the server enumerate all of
    // their histories, turning an incremental sync into a 300MB+ download.
    expect(mirrorFetchArgs("/tmp/codex.git", "main", 360)).toEqual([
      "--git-dir",
      "/tmp/codex.git",
      "fetch",
      "--prune",
      "--no-tags",
      "--depth",
      "360",
      "origin",
      "+refs/heads/main:refs/heads/main",
    ]);
  });
});
