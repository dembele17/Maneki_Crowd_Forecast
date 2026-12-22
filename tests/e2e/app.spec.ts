import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
async function nav(page: Page, name: string) {
  await page
    .getByRole("navigation")
    .getByRole("button", { name, exact: true })
    .click();
}
async function measurement(
  page: Page,
  vacant = "20",
  departures = "4",
  slot = "13:00",
) {
  await nav(page, "データ入力");
  await page.getByLabel("対象時間帯").selectOption(slot);
  await page.getByLabel("空室数（室）", { exact: true }).fill(vacant);
  await page.getByLabel("今後30分以内の退室予定（室）").fill(departures);
  await page.getByRole("button", { name: "実測を保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("実測を保存しました");
}
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-31T13:00:00+09:00") });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
});
test("架空の実測を作らず6画面を表示・縦横でページ全体が横にはみ出さない", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await expect(
    page.getByText("選択日の実測がまだありません。", { exact: false }),
  ).toBeVisible();
  for (const size of [
    { width: 834, height: 1194 },
    { width: 1194, height: 834 },
  ]) {
    await page.setViewportSize(size);
    for (const name of [
      "ホーム",
      "データ入力",
      "新規受付制限",
      "AI延長判断",
      "AI分析",
      "設定・管理",
    ]) {
      await nav(page, name);
      await expect(page.locator("main h1")).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    }
  }
  await page.screenshot({
    path: "test-results/ipad-settings-landscape.png",
    fullPage: true,
  });
  await nav(page, "ホーム");
  await page.screenshot({
    path: "test-results/ipad-home-landscape.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
test("入力・予測・受付表・手動変更保持・再起動後の永続化", async ({ page }) => {
  await measurement(page);
  await nav(page, "ホーム");
  await expect(page.locator(".stat.featured .stat-value")).toContainText("20");
  await expect(page.getByText("30分刻み", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /空室数の実測/ })).toBeVisible();
  await nav(page, "新規受付制限");
  const row = page.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "13:00", exact: true }),
  });
  await row.getByRole("button").first().click();
  await page.getByLabel("スタッフの最終設定").selectOption("90");
  await page.getByLabel("変更理由（任意）").fill("予約対応");
  await page
    .getByRole("button", { name: "最終設定を保存", exact: true })
    .click();
  await expect(row.getByRole("button").first()).toContainText("90分");
  await page.reload();
  await nav(page, "新規受付制限");
  await expect(
    page
      .getByRole("row")
      .filter({
        has: page.getByRole("rowheader", { name: "13:00", exact: true }),
      })
      .getByRole("button")
      .first(),
  ).toContainText("90分");
  await nav(page, "ホーム");
  await page.screenshot({
    path: "test-results/ipad-home-with-measurement.png",
    fullPage: true,
  });
});
test("POS累計のリセットを手動確認・過去実測を修正", async ({ page }) => {
  await measurement(page);
  await page.getByLabel("売上確認時刻").fill("12:00");
  await page.getByLabel("POS累計売上（円）").fill("10000");
  await page.getByRole("button", { name: "売上を保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("POS累計");
  await page.getByLabel("売上確認時刻").fill("13:00");
  await page.getByLabel("POS累計売上（円）").fill("100");
  await page.getByRole("button", { name: "売上を保存", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("リセット");
  await page.getByLabel("累計リセットを確認した").check();
  await page.getByRole("button", { name: "売上を保存", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "確認済み", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "2026-10-31 13:00の実測を修正" })
    .click();
  await page.getByLabel("空室数（室）", { exact: true }).fill("19");
  await page.getByRole("button", { name: "修正を保存", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "19室", exact: true }),
  ).toBeVisible();
  await nav(page, "設定・管理");
  await page.getByRole("tab", { name: "操作履歴" }).click();
  await expect(page.locator(".audit-list")).toContainText("修正");
});
test("10分前ルール・延長料金・スタッフ確定と退室予定補正", async ({ page }) => {
  await page.clock.setSystemTime(new Date("2026-10-31T19:00:00+09:00"));
  await measurement(page, "10", "2", "19:00");
  await nav(page, "AI延長判断");
  await page.getByLabel("現在の退室予定時刻").fill("19:11");
  await page.getByLabel("利用開始時刻").fill("18:00");
  await page.getByLabel("会員料金の対象を確認した").check();
  await page.getByLabel("選択プランの適用資格・条件を確認した").check();
  await page.getByLabel("希望延長時間（分）").fill("30");
  await page.getByLabel("ドリンクオプション").selectOption("standard");
  await page
    .getByRole("button", { name: "空室を確認して判定", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "延長受付は退室10分前から",
  );
  await expect(
    page.getByRole("button", { name: "スタッフの最終判断を確定", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("現在の退室予定時刻").fill("19:10");
  await page
    .getByRole("button", { name: "空室を確認して判定", exact: true })
    .click();
  await expect(
    page.getByRole("cell", { name: "¥2,420", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "スタッフの最終判断", exact: true })
    .selectOption("30");
  await page
    .getByLabel("この客は確認した退室予定集計に含まれますか？")
    .selectOption("yes");
  await page
    .getByRole("button", { name: "スタッフの最終判断を確定", exact: true })
    .click();
  await expect(
    page.getByText("スタッフの最終判断を保存しました。", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "補正済み", exact: true }),
  ).toBeVisible();
  await nav(page, "ホーム");
  await expect(
    page.locator(".stat").nth(2).locator(".stat-value"),
  ).toContainText("1");
});
test("モデルを含むJSONを外部保存し新しい端末へ復元", async ({
  page,
  browser,
}) => {
  await measurement(page);
  await nav(page, "設定・管理");
  await page.getByRole("tab", { name: "バックアップ・復元" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "バックアップを作成・保存", exact: true })
    .click();
  const download = await downloadPromise;
  const payload = await readFile((await download.path())!, "utf8");
  expect(JSON.parse(payload).data.models.length).toBeGreaterThan(0);
  await page
    .getByRole("button", { name: "iCloud等への保存完了", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "保存確認済み" }),
  ).toBeDisabled();
  const newContext = await browser.newContext({
    viewport: { width: 834, height: 1194 },
    timezoneId: "Asia/Tokyo",
  });
  const fresh = await newContext.newPage();
  await fresh.clock.install({ time: new Date("2026-10-31T13:00:00+09:00") });
  await fresh.goto("/");
  await nav(fresh, "設定・管理");
  await fresh.getByRole("tab", { name: "バックアップ・復元" }).click();
  await fresh.locator("input[type=file]").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(payload),
  });
  await expect(fresh.getByText("整合性チェック完了")).toBeVisible();
  await fresh
    .getByRole("button", { name: "このバックアップで復元", exact: true })
    .click();
  await expect(fresh.getByRole("status")).toContainText("復元しました");
  await nav(fresh, "ホーム");
  await expect(fresh.locator(".stat.featured .stat-value")).toContainText("20");
  await newContext.close();
});
test("オフライン再起動と未訪問画面・入力・予測", async ({ page, context }) => {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
  await expect(page.locator(".connection")).toContainText("オフライン");
  await measurement(page);
  await nav(page, "ホーム");
  await expect(page.getByRole("img", { name: /空室数の実測/ })).toBeVisible();
  await nav(page, "AI分析");
  await expect(
    page.getByRole("heading", { name: "AI分析", exact: true }),
  ).toBeVisible();
  await nav(page, "設定・管理");
  await expect(
    page.getByRole("button", { name: "CSVテンプレート", exact: true }),
  ).toBeVisible();
  await context.setOffline(false);
});
test("CSV取込プレビュー・料金変更履歴・未確認条件保持", async ({ page }) => {
  await nav(page, "設定・管理");
  const csv =
    "プラン,料金,開始,終了,有効開始,有効終了\nday,400,720,1079,2026-10-01,2026-10-31";
  await page.locator("input[type=file]").setInputFiles({
    name: "rates.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "¥400", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "確認した料金を取り込む", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const row = page.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "昼30分", exact: true }),
  });
  await expect(row).toContainText("¥400");
  await expect(row).toContainText("条件未確認");
  await page.getByRole("tab", { name: "操作履歴" }).click();
  await expect(page.locator(".audit-list")).toContainText("料金変更");
});
test("Excel取込の実ファイルを端末内で解析してプレビュー・保存", async ({
  page,
}) => {
  await nav(page, "設定・管理");
  await page
    .locator("input[type=file]")
    .setInputFiles("tests/fixtures/rates.xlsx");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "¥400", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "確認した料金を取り込む", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const row = page.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "昼30分", exact: true }),
  });
  await expect(row).toContainText("¥400");
  await expect(row).toContainText("条件未確認");
});
test("提供された料金表.xlsxを複数セクションのまま取り込む", async ({
  page,
}) => {
  await nav(page, "設定・管理");
  await page.locator("input[type=file]").setInputFiles("料金表.xlsx");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("rowheader", { name: "夜フリータイム", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("rowheader", {
      name: "スタンダード飲み放題 フリータイム",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("row").filter({
      has: page.getByRole("rowheader", {
        name: "夜フリータイム",
        exact: true,
      }),
    }),
  ).toContainText("17:00");
  await dialog
    .getByRole("button", { name: "確認した料金を取り込む", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "まふの料金を編集" }).click();
  await expect(page.getByLabel("条件・資格・不一致の確認メモ")).toHaveValue(
    /店舗確認済み：まふのコース料金は室料への追加料金/,
  );
  await expect(
    page.getByLabel("スタンダード飲み放題 追加料金（1名・利用1回）"),
  ).toHaveValue("1320");
  await expect(
    page.getByLabel("プレミアム飲み放題 追加料金（1名・利用1回）"),
  ).toHaveValue("1650");
  await expect(page.getByLabel("利用終了時刻（分・翌日可）")).toHaveValue(
    "1740",
  );
});
