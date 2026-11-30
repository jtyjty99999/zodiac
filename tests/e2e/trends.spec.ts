import { expect, test } from "@playwright/test";

test("trend radar opens from the sidebar with scan controls and disclaimer", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "趋势雷达" }).click();

  await expect(page).toHaveURL(/\/trends$/);
  await expect(page.getByRole("heading", { name: "趋势雷达", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: /开始扫描|重新扫描/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "近 7 天" })).toBeVisible();
  await expect(page.getByText("数据来源说明")).toBeVisible();
  await expect(page.getByText(/未直连 X\s*API/).first()).toBeVisible();
  await expect(
    page.getByText("还没有趋势报告").or(page.getByRole("heading", { name: "历史报告" })),
  ).toBeVisible();
});

test("trend page renders a stored report with tracking filters", async ({ page }) => {
  await page.goto("/trends");
  const filter = page.getByRole("link", { name: /已跟踪 \d+/ });
  test.skip((await filter.count()) === 0, "no successful trend report in this database");

  await expect(page.getByRole("link", { name: /全部 \d+/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /新增 \d+/ })).toBeVisible();
  await filter.click();
  await expect(page).toHaveURL(/view=tracked/);
});
