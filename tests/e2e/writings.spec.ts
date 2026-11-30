import { expect, test } from "@playwright/test";

test("writings page opens from the sidebar with a guarded form", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "写作" }).click();

  await expect(page).toHaveURL(/\/writings$/);
  await expect(page.getByRole("heading", { name: "写作", level: 1 })).toBeVisible();

  const topic = page.locator("#writing-topic");
  await expect(topic).toBeVisible();
  await expect(topic).toHaveAttribute("maxlength", "600");

  const busy = await page.getByText("已有写作进行中").count();
  test.skip(busy > 0, "a writing task is already running in this database");

  const submit = page.getByRole("button", { name: "开始写作" });
  await expect(submit).toBeDisabled();

  await topic.fill("上下文压缩在真实开发中的用法");
  const hasHarnesses = (await page.locator('input[type="checkbox"]').count()) > 0;
  if (hasHarnesses) {
    await expect(submit).toBeEnabled();
  } else {
    await expect(submit).toBeDisabled();
    await expect(page.getByText(/尚未添加任何 harness/)).toBeVisible();
  }
});

test("writing prompt editor expands with save and reset", async ({ page }) => {
  await page.goto("/writings");
  const summary = page.getByText("写作提示词（风格与结构，可编辑）");
  await summary.click();

  const editor = page.locator("details textarea");
  await expect(editor).toBeVisible();
  await expect(editor).toHaveValue(/技术科普|场景/);
  await expect(page.getByRole("button", { name: "保存提示词" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "恢复默认（需保存）" })).toBeVisible();
});
