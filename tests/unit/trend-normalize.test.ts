import { describe, expect, test } from "vitest";
import {
  MAX_HEAT_REASONS,
  MAX_SUMMARY_CHARS,
  MAX_TREND_ITEMS,
  MAX_TREND_LINKS,
  normalizeTrendItems,
} from "@/lib/trends/prompt";

const SUMMARY = "这是一个足够长的趋势分析摘要，用来通过校验。";

function rawItem(overrides: Record<string, unknown> = {}) {
  return {
    name: "Example Agent",
    repoUrl: "https://github.com/Owner/Repo.git",
    summary: SUMMARY,
    heatScore: 72,
    heatReasons: ["最近一周讨论增多"],
    links: [{ url: "https://x.com/example/status/1", title: "Launch thread" }],
    ...overrides,
  };
}

describe("normalizeTrendItems", () => {
  test("rejects a response without an items array", () => {
    expect(() => normalizeTrendItems(null)).toThrow("AI 未返回趋势条目");
    expect(() => normalizeTrendItems({ items: "nope" })).toThrow("AI 未返回趋势条目");
  });

  test("rejects a response where every item is unusable", () => {
    expect(() =>
      normalizeTrendItems({
        items: [
          rawItem({ links: [] }),
          rawItem({ summary: "too short" }),
          rawItem({ heatScore: Number.NaN }),
          "not an object",
        ],
      }),
    ).toThrow("AI 返回的趋势条目均不可用");
  });

  test("normalizes a valid item and derives identity server-side", () => {
    const [item] = normalizeTrendItems({ items: [rawItem()] });

    expect(item).toMatchObject({
      key: "github:owner/repo",
      name: "Example Agent",
      repoUrl: "https://github.com/Owner/Repo",
      heatScore: 72,
      heatReasons: ["最近一周讨论增多"],
      github: null,
    });
    expect(item.links).toEqual([
      { url: "https://x.com/example/status/1", title: "Launch thread", kind: "x" },
    ]);
  });

  test("clamps scores, truncates text and dedupes reasons", () => {
    const longName = "N".repeat(100);
    const [item] = normalizeTrendItems({
      items: [
        rawItem({
          name: longName,
          summary: "长".repeat(2_000),
          heatScore: 999.6,
          heatReasons: ["a".repeat(200), "a".repeat(200), "唯一理由"],
        }),
      ],
    });

    expect(item.name).toHaveLength(80);
    expect(item.summary).toHaveLength(MAX_SUMMARY_CHARS);
    expect(item.heatScore).toBe(100);
    expect(item.heatReasons).toEqual(["a".repeat(120), "唯一理由"]);
  });

  test("keeps only public https links and derives kinds from the host", () => {
    const [item] = normalizeTrendItems({
      items: [
        rawItem({
          links: [
            { url: "https://twitter.com/example/status/2", title: "" },
            { url: "https://github.com/owner/repo", title: "Repo" },
            { url: "https://example.com/blog/post", title: "Blog" },
            { url: "http://example.com/insecure", title: "HTTP" },
            { url: "javascript:alert(1)", title: "JS" },
            { url: "data:text/html,hi", title: "Data" },
            { url: "https://localhost/private", title: "Local" },
            { url: "https://192.168.1.1/admin", title: "IP" },
            { url: "https://user:pass@example.com/secret", title: "Userinfo" },
            { url: "https://blog.example.internal/post", title: "Internal" },
          ],
        }),
      ],
    });

    expect(item.links).toHaveLength(3);
    expect(item.links.map((link) => link.kind)).toEqual(["x", "github", "web"]);
    expect(item.links[0].title).toBe("twitter.com");
  });

  test("drops items without a usable link and caps links", () => {
    expect(() =>
      normalizeTrendItems({ items: [rawItem({ links: [{ url: "http://local/x", title: "" }] })] }),
    ).toThrow("AI 返回的趋势条目均不可用");

    const manyLinks = Array.from({ length: 10 }, (_, index) => ({
      url: `https://example.com/post/${index}`,
      title: `Post ${index}`,
    }));
    const [item] = normalizeTrendItems({ items: [rawItem({ links: manyLinks })] });
    expect(item.links).toHaveLength(MAX_TREND_LINKS);
  });

  test("keeps repo-less items with a name key and nulls invalid repositories", () => {
    const [noRepo, invalidRepo] = normalizeTrendItems({
      items: [
        rawItem({ repoUrl: "" }),
        rawItem({ name: "Other Agent", repoUrl: "ftp://example.com/a/b" }),
      ],
    });

    expect(noRepo.repoUrl).toBeNull();
    expect(noRepo.key).toBe("name:example-agent");
    expect(invalidRepo.repoUrl).toBeNull();
    expect(invalidRepo.key).toBe("name:other-agent");
  });

  test("dedupes by repository key, keeping the hotter copy and merging links", () => {
    const items = normalizeTrendItems({
      items: [
        rawItem({
          heatScore: 40,
          links: [{ url: "https://example.com/old", title: "Old" }],
        }),
        rawItem({
          heatScore: 90,
          repoUrl: "https://github.com/owner/repo",
          links: [{ url: "https://example.com/new", title: "New" }],
        }),
      ],
    });

    expect(items).toHaveLength(1);
    expect(items[0].heatScore).toBe(90);
    expect(items[0].links.map((link) => link.url)).toEqual([
      "https://example.com/old",
      "https://example.com/new",
    ]);
  });

  test("sorts by heat and caps the list", () => {
    const raw = Array.from({ length: 12 }, (_, index) =>
      rawItem({
        name: `Agent ${index}`,
        repoUrl: `https://github.com/owner/agent-${index}`,
        heatScore: index * 5,
      }),
    );

    const items = normalizeTrendItems({ items: raw });

    expect(items).toHaveLength(MAX_TREND_ITEMS);
    expect(items[0].name).toBe("Agent 11");
    const scores = items.map((item) => item.heatScore);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  test("drops Orca entries and respects the heat reason cap", () => {
    const items = normalizeTrendItems({
      items: [
        rawItem({ name: "Orca" }),
        rawItem({ name: "Renamed", repoUrl: "https://github.com/some/ORCA" }),
        rawItem({
          name: "Orcas",
          repoUrl: "https://github.com/some/orcas",
          heatReasons: Array.from({ length: MAX_HEAT_REASONS + 2 }, (_, index) => `理由 ${index}`),
        }),
      ],
    });

    expect(items.map((item) => item.name)).toEqual(["Orcas"]);
    expect(items[0].heatReasons).toHaveLength(MAX_HEAT_REASONS);
  });
});
