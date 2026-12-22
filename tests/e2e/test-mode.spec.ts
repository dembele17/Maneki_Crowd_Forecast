import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PRODUCTION_DB_NAME, TEST_DB_NAME } from "../../src/domain/environment";
async function nav(page: Page, name: string) {
  await page
    .getByRole("navigation")
    .getByRole("button", { name, exact: true })
    .click();
}
async function rows(page: Page, database: string, table: string) {
  return page.evaluate(
    async ({ database, table }) =>
      await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const opening = indexedDB.open(database);
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const tx = db.transaction(table, "readonly");
          const request = tx.objectStore(table).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
          tx.oncomplete = () => db.close();
        };
      }),
    { database, table },
  );
}
async function input(page: Page, vacant: string, time: string) {
  await nav(page, "データ入力");
  await page.getByLabel("対象時間帯").selectOption(time);
  await page.getByLabel("空室数（室）", { exact: true }).fill(vacant);
  await page.getByLabel("今後30分以内の退室予定（室）").fill("1");
  await page.getByRole("button", { name: "実測を保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("実測を保存しました");
}
async function enterTest(page: Page, date: string) {
  await page.getByLabel("仮想日時（日本時間）").fill(date);
  await page
    .getByRole("button", { name: "テストモードに切替", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "テストモード", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
}
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-31T13:00:00+09:00") });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
});
test("仮想の平日で入力・予測・受付・延長・学習・料金を操作しても本番へ混入しない", async ({
  page,
}) => {
  test.setTimeout(90000);
  await input(page, "20", "13:00");
  await nav(page, "ホーム");
  await expect(page.getByRole("img", { name: /空室数の実測/ })).toBeVisible();
  await expect
    .poll(async () =>
      String(
        (await rows(page, PRODUCTION_DB_NAME, "settings"))[0].lastMaintenance,
      ),
    )
    .not.toBe("");
  const modelsBefore = await rows(page, PRODUCTION_DB_NAME, "models");
  const ratesBefore = await rows(page, PRODUCTION_DB_NAME, "rates");
  await enterTest(page, "2026-10-30T19:00");
  await expect(page.locator(".live-clock")).toContainText("19:00");
  await expect(page.locator(".stat.featured .stat-value")).toContainText("—");
  await input(page, "5", "19:00");
  await page.getByLabel("売上確認時刻").fill("19:00");
  await page.getByLabel("POS累計売上（円）").fill("9000");
  await page.getByRole("button", { name: "売上を保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("POS累計");
  await nav(page, "ホーム");
  await expect(page.locator(".stat.featured .stat-value")).toContainText("5");
  await expect(page.getByRole("img", { name: /空室数の実測/ })).toBeVisible();
  const predictions = await rows(page, TEST_DB_NAME, "forecasts");
  expect(String(predictions.at(-1)?.createdAt)).toMatch(/^2026-10-30T10:00/);
  expect(JSON.stringify(predictions.at(-1)?.points)).toContain(
    "2026-10-30T10:30:00.000Z",
  );
  await nav(page, "新規受付制限");
  await page.getByLabel("プラン", { exact: true }).selectOption("night");
  const row = page.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "19:00", exact: true }),
  });
  await row.getByRole("button").first().click();
  await page.getByLabel("スタッフの最終設定").selectOption("90");
  await page
    .getByRole("button", { name: "最終設定を保存", exact: true })
    .click();
  await expect(row.getByRole("button").first()).toContainText("90分");
  await nav(page, "AI延長判断");
  await page.getByLabel("現在の退室予定時刻").fill("2026-10-30T19:10");
  await page.getByLabel("利用開始時刻").fill("2026-10-30T18:00");
  await page.getByLabel("会員料金の対象を確認した").check();
  await page.getByLabel("選択プランの適用資格・条件を確認した").check();
  await page
    .getByRole("button", { name: "空室を確認して判定", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "スタッフの最終判断", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "スタッフの最終判断", exact: true })
    .selectOption("30");
  await page
    .getByRole("button", { name: "スタッフの最終判断を確定", exact: true })
    .click();
  await expect(
    page.getByText("スタッフの最終判断を保存しました。", { exact: true }),
  ).toBeVisible();
  expect(await rows(page, TEST_DB_NAME, "extensions")).toHaveLength(1);
  expect(await rows(page, PRODUCTION_DB_NAME, "extensions")).toHaveLength(0);
  await nav(page, "AI分析");
  await page
    .getByRole("button", { name: "モデルを比較・更新", exact: true })
    .click();
  await expect
    .poll(async () => (await rows(page, TEST_DB_NAME, "models")).length)
    .toBe(2);
  expect(await rows(page, PRODUCTION_DB_NAME, "models")).toEqual(modelsBefore);
  await nav(page, "設定・管理");
  await page.getByRole("button", { name: "昼30分の料金を編集" }).click();
  await page.getByLabel("税込室料（1名）").fill("777");
  await page.getByRole("button", { name: "料金を保存", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await rows(page, PRODUCTION_DB_NAME, "rates")).toEqual(ratesBefore);
  await page.getByRole("tab", { name: "バックアップ・復元" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "バックアップを作成・保存", exact: true })
    .click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain("maneki-test-backup");
  const backup = await readFile((await download.path())!);
  expect(JSON.parse(backup.toString()).environment).toBe("test");
  await page
    .getByRole("button", { name: "通常モードに戻す", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "テストモード", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".live-clock")).toContainText("13:");
  await expect(page.locator(".stat.featured .stat-value")).toContainText("20");
  expect(await rows(page, PRODUCTION_DB_NAME, "models")).toEqual(modelsBefore);
  expect(await rows(page, PRODUCTION_DB_NAME, "observations")).toHaveLength(1);
  expect(await rows(page, PRODUCTION_DB_NAME, "pos")).toHaveLength(0);
  await nav(page, "設定・管理");
  await page.getByRole("tab", { name: "バックアップ・復元" }).click();
  await page.locator("input[type=file]").setInputFiles({
    name: "test-backup.json",
    mimeType: "application/json",
    buffer: backup,
  });
  await expect(page.getByRole("alert")).toContainText("相互に復元できません");
  await expect(
    page.getByRole("button", { name: "このバックアップで復元", exact: true }),
  ).toHaveCount(0);
});
test("テストデータの一括削除後も本番実測とモデルを保持する", async ({
  page,
}) => {
  await input(page, "20", "13:00");
  await enterTest(page, "2026-10-30T03:00");
  await input(page, "2", "03:00");
  await page
    .getByRole("button", { name: "テストデータを一括削除", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "テストモード", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".stat.featured .stat-value")).toContainText("—");
  for (const table of [
    "observations",
    "pos",
    "forecasts",
    "extensions",
    "restrictions",
    "adjustments",
    "snapshots",
  ])
    expect(await rows(page, TEST_DB_NAME, table)).toHaveLength(0);
  const models = await rows(page, TEST_DB_NAME, "models");
  expect(models).toHaveLength(1);
  expect(models[0].samples).toBe(0);
  expect(await rows(page, PRODUCTION_DB_NAME, "observations")).toHaveLength(1);
  await page
    .getByRole("button", { name: "通常モードに戻す", exact: true })
    .click();
  await expect(page.locator(".stat.featured .stat-value")).toContainText("20");
  await expect(page.locator(".live-clock")).toContainText("13:");
});
test("通常モードは実際の営業時間外に判断せず仮想時計だけを変更できる", async ({
  page,
}) => {
  await page.clock.setSystemTime(new Date("2026-10-30T11:00:00+09:00"));
  await page.reload();
  await nav(page, "新規受付制限");
  await expect(
    page.getByText(
      "通常モードの受付制限AI・延長判断AIは土曜日12:00〜23:00のみ利用できます。",
      { exact: false },
    ),
  ).toBeVisible();
  await expect(page.locator(".restriction-table")).toHaveCount(0);
  await nav(page, "AI延長判断");
  await expect(
    page.getByRole("button", { name: "空室を確認して判定", exact: true }),
  ).toHaveCount(0);
  await enterTest(page, "2026-10-28T13:00");
  await input(page, "8", "13:00");
  await nav(page, "AI延長判断");
  await page.getByLabel("現在のプラン").selectOption("day");
  await page.getByLabel("現在の退室予定時刻").fill("2026-10-28T13:11");
  await page.getByLabel("利用開始時刻").fill("2026-10-28T12:00");
  await page.getByLabel("会員料金の対象を確認した").check();
  await page.getByLabel("選択プランの適用資格・条件を確認した").check();
  await page
    .getByRole("button", { name: "空室を確認して判定", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "延長受付は退室10分前から",
  );
  await page.getByLabel("仮想日時（日本時間）").fill("2026-10-29T22:00");
  await page
    .getByRole("button", { name: "仮想日時を適用", exact: true })
    .click();
  await expect(page.locator(".live-clock")).toContainText("22:00");
  await expect(page.getByLabel("対象日")).toHaveValue("2026-10-29");
  expect(await rows(page, TEST_DB_NAME, "observations")).toHaveLength(1);
  await page.screenshot({
    path: "test-results/test-mode-ipad.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "通常モードに戻す", exact: true })
    .click();
  await expect(page.locator(".live-clock")).toContainText("11:");
  await nav(page, "新規受付制限");
  await expect(page.locator(".restriction-table")).toHaveCount(0);
});
