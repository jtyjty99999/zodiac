import { describe, expect, test } from "vitest";
import { normalizeWritingDraft, sanitizeMermaidBlocks } from "@/lib/writings/prompt";

const CONTENT = `# 标题

${"开头段落讲清楚使用场景与痛点，让读者立刻知道这篇文章要解决什么问题。".repeat(8)}

## 功能对比

| 功能 | A | B |
| --- | --- | --- |
| 上下文压缩 | 支持 | 部分支持 |

## 实现概览

- 先摘要再压缩。
- 保留最近消息。

\`\`\`mermaid
flowchart LR
  A[输入] --> B[摘要]
  B --> C[压缩]
\`\`\`
`;

function draft(overrides: Record<string, unknown> = {}) {
  return {
    title: "一篇文章",
    dek: "一句导语",
    contentMd: CONTENT,
    social: { summary: "社交摘要", thread: ["1/n 第一条", "2/n 第二条", "3/n 第三条"] },
    sources: [{ title: "Docs", url: "https://example.com/docs" }],
    ...overrides,
  };
}

describe("normalizeWritingDraft", () => {
  test("rejects non-objects and too-short bodies", () => {
    expect(() => normalizeWritingDraft("nope", { fallbackTopic: "t" })).toThrow("AI 未返回");
    expect(() =>
      normalizeWritingDraft(draft({ contentMd: "太短" }), { fallbackTopic: "t" }),
    ).toThrow("正文");
  });

  test("falls back to the topic, first paragraph and a filled thread", () => {
    const result = normalizeWritingDraft(
      draft({ title: "", dek: "", social: { summary: "", thread: [] } }),
      { fallbackTopic: "上下文压缩怎么用" },
    );

    expect(result.draft.title).toBe("标题");
    expect(result.draft.dek.length).toBeGreaterThan(0);
    expect(result.draft.social.summary.length).toBeGreaterThan(0);
    expect(result.draft.social.thread.length).toBeGreaterThanOrEqual(3);
    expect(result.draft.social.thread.length).toBeLessThanOrEqual(8);
    expect(result.summary).toBeNull();
  });

  test("truncates oversized fields instead of dropping the article", () => {
    const result = normalizeWritingDraft(
      draft({
        title: "标".repeat(200),
        dek: "导".repeat(400),
        social: {
          summary: "摘".repeat(700),
          thread: Array.from({ length: 12 }, (_, index) => `${index}-${"帖".repeat(600)}`),
        },
      }),
      { fallbackTopic: "topic" },
    );

    expect(result.draft.title).toHaveLength(120);
    expect(result.draft.dek).toHaveLength(300);
    expect(result.draft.social.summary).toHaveLength(500);
    expect(result.draft.social.thread).toHaveLength(8);
    expect(result.draft.social.thread[0].length).toBeLessThanOrEqual(500);
  });

  test("filters unsafe, duplicate and malformed sources", () => {
    const result = normalizeWritingDraft(
      draft({
        sources: [
          { title: "Docs", url: "https://example.com/docs" },
          { title: "Dup", url: "https://example.com/docs" },
          { title: "HTTP", url: "http://example.com/a" },
          { title: "Local", url: "https://localhost/a" },
          { title: "IP", url: "https://127.0.0.1/a" },
          { title: "User", url: "https://user:pass@example.com/a" },
          { title: "", url: "https://www.example.org/page" },
          { url: "https://example.com/no-title" },
        ],
      }),
      { fallbackTopic: "topic" },
    );

    expect(result.draft.sources).toEqual([
      { title: "Docs", url: "https://example.com/docs" },
      { title: "example.org", url: "https://www.example.org/page" },
      { title: "example.com", url: "https://example.com/no-title" },
    ]);
  });

  test("returns a summary for conversational edits", () => {
    const result = normalizeWritingDraft(draft({ summary: "补充了一个场景" }), {
      fallbackTopic: "topic",
      requireSummary: true,
    });
    expect(result.summary).toBe("补充了一个场景");

    const fallback = normalizeWritingDraft(draft(), {
      fallbackTopic: "topic",
      requireSummary: true,
    });
    expect(fallback.summary).toBe("已按你的要求修改文章。");
  });
});

describe("sanitizeMermaidBlocks", () => {
  test("keeps allowed diagrams and downgrades interactive syntax", () => {
    const input = [
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      "  click A callCallback",
      "  classDef bad fill:#f00",
      "```",
    ].join("\n");

    const output = sanitizeMermaidBlocks(input);

    expect(output).toContain("flowchart LR");
    expect(output.match(/```mermaid/g)).toHaveLength(1);
    expect(output).toContain("```text");
  });

  test("keeps at most two diagrams", () => {
    const block = "```mermaid\nflowchart LR\n  A --> B\n```";
    const output = sanitizeMermaidBlocks([block, block, block].join("\n"));

    expect(output.match(/```mermaid/g)).toHaveLength(2);
    expect(output.match(/```text/g)).toHaveLength(1);
  });

  test("rejects unsupported diagram types", () => {
    const output = sanitizeMermaidBlocks("```mermaid\ngantt\n  title A\n```");
    expect(output).toContain("```text");
  });
});
