import { test, expect, type Page, type Locator } from "@playwright/test";

async function nav(page: Page, name: string) {
  await page
    .getByRole("navigation")
    .getByRole("button", { name, exact: true })
    .click();
}
function row(page: Page, time = "13:00") {
  return page
    .locator(".restriction-table")
    .getByRole("row")
    .filter({
      has: page.getByRole("rowheader", { name: time, exact: true }),
    });
}
const result = (page: Page) => page.getByTestId("admission-lookup-result");
async function agrees(page: Page, cell: Locator) {
  await expect
    .poll(async () => {
      const text = (await cell.innerText()).trim();
      return (
        (await result(page).innerText()).trim() ===
        (text.endsWith("分") ? `${text}まで` : text)
      );
    })
    .toBe(true);
}
async function measurement(page: Page, time = "13:00") {
  await nav(page, "データ入力");
  await page.getByLabel("対象時間帯").selectOption(time);
  await page.getByLabel("空室数（室）", { exact: true }).fill("20");
  await page.getByLabel("今後30分以内の退室予定（室）").fill("4");
  await page.getByRole("button", { name: "実測を保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("実測を保存しました");
  await nav(page, "ホーム");
  await expect(page.getByRole("img", { name: /空室数の実測/ })).toBeVisible();
  await nav(page, "新規受付制限");
  await expect(page.locator(".restriction-table")).toBeVisible();
}
async function override(page: Page, cell: Locator, minutes: string) {
  await cell.click();
  await page.getByLabel("スタッフの最終設定").selectOption(minutes);
  await page.getByLabel("変更理由（任意）").fill("確認欄の照合");
  await page
    .getByRole("button", { name: "最終設定を保存", exact: true })
    .click();
  await expect(cell).toContainText(`${minutes}分`);
}
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-31T13:00:00+09:00") });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
});

test("全プランと人数区分の境界で確認欄と表が一致する", async ({ page }) => {
  await measurement(page);
  await page.getByLabel("さらに人数を追加").fill("5");
  const plans = await page
    .getByLabel("プラン", { exact: true })
    .locator("option")
    .evaluateAll((options) =>
      options.map((o) => (o as HTMLOptionElement).value),
    );
  for (const plan of plans) {
    await page.getByLabel("プラン", { exact: true }).selectOption(plan);
    await page
      .getByLabel("いまの受付制限のプラン", { exact: true })
      .selectOption(plan);
    for (const count of [1, 2, 3, 4, 5]) {
      await page.getByLabel("利用人数", { exact: true }).fill(String(count));
      await agrees(
        page,
        row(page)
          .getByRole("button")
          .nth(count - 1),
      );
    }
  }
  await page
    .getByLabel("いまの受付制限のプラン", { exact: true })
    .selectOption("day");
  await expect(result(page)).toHaveText("制限なし");
  await page
    .getByLabel("いまの受付制限のプラン", { exact: true })
    .selectOption("mafu");
  await page.getByLabel("利用人数", { exact: true }).fill("1");
  await expect(result(page)).toHaveText("受付不可");
  await expect(page.locator(".admission-lookup-answer")).toContainText(
    "2026-10-31 · 13:00〜13:30",
  );
});

test("手動設定は個別人数・4人以上・追加列に対応し解除と再読込も表と一致する", async ({
  page,
}) => {
  await measurement(page);
  await page.getByLabel("利用人数", { exact: true }).fill("1");
  await override(page, row(page).getByRole("button").nth(0), "90");
  await expect(result(page)).toHaveText("90分まで");
  await agrees(page, row(page).getByRole("button").nth(0));
  await override(page, row(page).getByRole("button").nth(3), "60");
  for (const count of [4, 5, 20]) {
    await page.getByLabel("利用人数", { exact: true }).fill(String(count));
    await expect(result(page)).toHaveText("60分まで");
    await agrees(page, row(page).getByRole("button").nth(3));
  }
  await page.getByLabel("さらに人数を追加").fill("6");
  await override(page, row(page).getByRole("button").nth(4), "120");
  await page.getByLabel("利用人数", { exact: true }).fill("6");
  await expect(result(page)).toHaveText("120分まで");
  await agrees(page, row(page).getByRole("button").nth(4));
  await page
    .getByLabel("いまの受付制限のプラン", { exact: true })
    .selectOption("zero");
  await expect(page.getByLabel("プラン", { exact: true })).toHaveValue("day");
  await page.reload();
  await nav(page, "新規受付制限");
  await page.getByLabel("利用人数", { exact: true }).fill("6");
  await expect(result(page)).toHaveText("120分まで");
  await page.getByLabel("さらに人数を追加").fill("6");
  await agrees(page, row(page).getByRole("button").nth(4));
  await page.getByLabel("さらに人数を追加").fill("");
  await expect(result(page)).toHaveText("120分まで");
  await page.getByLabel("利用人数", { exact: true }).fill("5");
  await expect(result(page)).toHaveText("60分まで");
  await row(page).getByRole("button").nth(3).click();
  await page
    .getByRole("button", { name: "手動変更を解除", exact: true })
    .click();
  await expect(result(page)).toHaveText("制限なし");
  await agrees(page, row(page).getByRole("button").nth(3));
});

test("データなし・不正人数・未確認料金で推測せず、スマートフォンでも収まる", async ({
  page,
}) => {
  await nav(page, "新規受付制限");
  await expect(result(page)).toHaveText("要確認");
  for (const value of ["", "0", "-1", "1.5"]) {
    await page.getByLabel("利用人数", { exact: true }).fill(value);
    await expect(result(page)).toHaveCount(0);
    await expect(page.locator(".admission-lookup-answer")).toContainText(
      "1人以上の整数で入力してください",
    );
    await expect(page.getByLabel("利用人数", { exact: true })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  }
  await page.getByLabel("利用人数", { exact: true }).fill("2");
  await expect(result(page)).toHaveText("要確認");
  await measurement(page);
  await nav(page, "設定・管理");
  await page.locator("input[type=file]").setInputFiles({
    name: "unconfirmed.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "プラン,料金,開始,終了,有効開始,有効終了\nday,400,720,1079,2026-10-01,2026-10-31",
    ),
  });
  await page
    .getByRole("button", { name: "確認した料金を取り込む", exact: true })
    .click();
  await nav(page, "新規受付制限");
  await expect(result(page)).toHaveText("要確認");
  await expect(page.locator(".admission-lookup-answer")).toContainText(
    "料金の有効期間・未確認条件",
  );
  await agrees(page, row(page).getByRole("button").nth(1));
  await override(page, row(page).getByRole("button").nth(1), "60");
  await expect(result(page)).toHaveText("60分まで");
  await agrees(page, row(page).getByRole("button").nth(1));
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(result(page)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/admission-lookup-mobile.png",
    fullPage: true,
  });
});

test("通常の日本時間でも30分の境界で更新し、期限切れ料金を有効にしない", async ({
  page,
}) => {
  await page.clock.fastForward(29 * 60_000);
  await measurement(page);
  await page.getByLabel("利用人数", { exact: true }).fill("1");
  await expect(page.locator(".admission-lookup-answer")).toContainText(
    "13:00〜13:30",
  );
  await override(page, row(page, "13:30").getByRole("button").nth(0), "120");
  await page.clock.fastForward(60_000);
  await expect(page.locator(".admission-lookup-answer")).toContainText(
    "13:30〜14:00",
  );
  await expect(result(page)).toHaveText("120分まで");
  await agrees(page, row(page, "13:30").getByRole("button").nth(0));
  await page.clock.setSystemTime(new Date("2026-11-07T13:00:00+09:00"));
  await page.reload();
  await measurement(page);
  await page.getByLabel("利用人数", { exact: true }).fill("4");
  await expect(result(page)).toHaveText("要確認");
  await expect(page.locator(".admission-lookup-answer")).toContainText(
    "料金の有効期間・未確認条件",
  );
  await agrees(page, row(page).getByRole("button").nth(3));
});

test("仮想時計の時間帯切替・対象日・通常モードの利用時間制限に従う", async ({
  page,
}) => {
  await page.getByLabel("仮想日時（日本時間）").fill("2026-10-30T16:59");
  await page
    .getByRole("button", { name: "テストモードに切替", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
  await measurement(page, "16:30");
  await page
    .getByLabel("いまの受付制限のプラン", { exact: true })
    .selectOption("free");
  await page.getByLabel("プラン", { exact: true }).selectOption("free");
  await expect(result(page)).toHaveText("受付不可");
  await agrees(page, row(page, "16:30").getByRole("button").nth(1));
  await override(page, row(page, "17:00").getByRole("button").nth(1), "90");
  await page.clock.fastForward(60_000);
  await expect(page.locator(".admission-lookup-answer")).toContainText(
    "2026-10-30 · 17:00〜17:30",
  );
  await expect(result(page)).toHaveText("90分まで");
  await agrees(page, row(page, "17:00").getByRole("button").nth(1));
  await page.getByLabel("対象日", { exact: true }).fill("2026-10-29");
  await expect(page.locator(".admission-lookup-answer")).toContainText(
    "2026-10-29 · 17:00〜17:30",
  );
  await expect(result(page)).toHaveText("要確認");
  await page
    .getByRole("button", { name: "通常モードに戻す", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
  await nav(page, "新規受付制限");
  await expect(page.locator(".admission-lookup-answer")).toContainText(
    "2026-10-31 · 13:00〜13:30",
  );
  await page.clock.setSystemTime(new Date("2026-10-30T11:00:00+09:00"));
  await page.clock.fastForward(1000);
  await expect(page.locator(".admission-lookup")).toHaveCount(0);
  await expect(page.locator(".restriction-table")).toHaveCount(0);
});
