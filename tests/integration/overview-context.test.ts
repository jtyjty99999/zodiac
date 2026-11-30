import { describe, expect, test } from "vitest";
import {
  getFeatureByKey,
  setFeatureSupport,
  type Taxonomy,
  upsertTaxonomy,
} from "@/lib/db/repositories/catalog";
import { createHarness } from "@/lib/db/repositories/harnesses";
import { buildHarnessDigest, MAX_DIFFERENTIATING_FEATURES } from "@/lib/overview/context";
import { makeDb } from "./helpers";

const DAY = "2026-11-19";

function taxonomy(featureCount: number): Taxonomy {
  return {
    modules: [{ key: "core", name: "核心", sortOrder: 1 }],
    features: Array.from({ length: featureCount }, (_, index) => ({
      key: `core.f${index}`,
      module: "core",
      name: `能力 ${index}`,
    })),
  };
}

function seeded(featureCount = 4) {
  const db = makeDb();
  const codex = createHarness(db, {
    slug: "digest-codex",
    name: "Codex",
    repoUrl: "https://github.com/a/codex",
  }).harness;
  const pi = createHarness(db, {
    slug: "digest-pi",
    name: "Pi",
    repoUrl: "https://github.com/a/pi",
  }).harness;
  upsertTaxonomy(db, taxonomy(featureCount), new Date(`${DAY}T12:00:00Z`));
  return { db, codex, pi };
}

function setStatus(
  db: ReturnType<typeof makeDb>,
  featureKey: string,
  harnessId: number,
  status: "yes" | "partial" | "no" | "unknown",
  notes?: string,
) {
  const feature = getFeatureByKey(db, featureKey);
  if (!feature) throw new Error(`missing feature ${featureKey}`);
  setFeatureSupport(db, feature.id, harnessId, { status, notes: notes ?? null, updatedDay: DAY });
}

describe("buildHarnessDigest", () => {
  test("summarizes coverage and the harness's unique capabilities", () => {
    const { db, codex, pi } = seeded();
    setStatus(db, "core.f0", codex.id, "yes", "统一的工具事件流");
    setStatus(db, "core.f0", pi.id, "no");
    setStatus(db, "core.f1", codex.id, "partial");
    setStatus(db, "core.f1", pi.id, "unknown");
    setStatus(db, "core.f2", codex.id, "yes");
    setStatus(db, "core.f2", pi.id, "yes");
    setStatus(db, "core.f3", codex.id, "no");
    setStatus(db, "core.f3", pi.id, "yes");

    const digest = buildHarnessDigest(db, codex.id);

    expect(digest).toContain("### 覆盖率");
    expect(digest).toContain("Codex：✓ 2 · ◐ 1 · ✗ 1 · ? 0（覆盖率 62.5%）");
    expect(digest).toContain("### 差异化能力");
    expect(digest).toContain("能力 0（core.f0）：支持 — 统一的工具事件流");
    expect(digest).toContain("能力 1（core.f1）：部分支持");
    // Shared capability and unsupported ones are not "differentiating".
    const [differentiating] = digest.split("### 明显缺口");
    expect(differentiating).not.toContain("能力 2（core.f2）");
    expect(differentiating).not.toContain("能力 3（core.f3）");
    expect(digest).toContain("### 明显缺口");
    expect(digest).toContain("能力 3（core.f3）：不支持");
  });

  test("caps differentiating features and reports how many were hidden", () => {
    const total = MAX_DIFFERENTIATING_FEATURES + 3;
    const { db, codex, pi } = seeded(total);
    for (let index = 0; index < total; index += 1) {
      setStatus(db, `core.f${index}`, codex.id, "yes");
      setStatus(db, `core.f${index}`, pi.id, "no");
    }

    const digest = buildHarnessDigest(db, codex.id);
    const listed = digest.split("\n").filter((line) => line.startsWith("- 能力"));
    expect(listed).toHaveLength(MAX_DIFFERENTIATING_FEATURES);
    expect(digest).toContain("其余 3 个差异化功能点未列出");
  });

  test("handles a harness without unique capabilities", () => {
    const { db, codex, pi } = seeded(1);
    setStatus(db, "core.f0", codex.id, "yes");
    setStatus(db, "core.f0", pi.id, "yes");

    const digest = buildHarnessDigest(db, codex.id);
    expect(digest).toContain("该 harness 没有单独支持的能力");
    expect(digest).not.toContain("### 明显缺口");
  });

  test("rejects an unknown harness", () => {
    const { db } = seeded(1);
    expect(() => buildHarnessDigest(db, 999)).toThrow(/Harness not found/);
  });
});
