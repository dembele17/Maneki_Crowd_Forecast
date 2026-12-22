import { test, expect, type Page } from "@playwright/test";
import { TEST_DB_NAME } from "../../src/domain/environment";
async function nav(page: Page, name: string) {
  await page
    .getByRole("navigation")
    .getByRole("button", { name, exact: true })
    .click();
}
async function applyTime(page: Page, value: string) {
  await page.getByLabel("仮想日時（日本時間）").fill(value);
  const apply = page.getByRole("button", {
    name: "仮想日時を適用",
    exact: true,
  });
  if (await apply.count()) await apply.click();
  else
    await page
      .getByRole("button", { name: "テストモードに切替", exact: true })
      .click();
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "テストモード", exact: true }),
  ).toBeVisible();
}
async function readTable(page: Page, table: string) {
  return page.evaluate(
    async ({ table, name }) =>
      await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const opening = indexedDB.open(name);
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const tx = db.transaction(table);
          const req = tx.objectStore(table).getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
          tx.oncomplete = () => db.close();
        };
      }),
    { table, name: TEST_DB_NAME },
  );
}
async function saveInput(
  page: Page,
  time: string,
  vacant: string,
  total: string,
  reset = false,
) {
  await nav(page, "データ入力");
  await page.getByLabel("対象時間帯").selectOption(time);
  await page.getByLabel("空室数（室）", { exact: true }).fill(vacant);
  await page.getByLabel("今後30分以内の退室予定（室）").fill("0");
  await page.getByRole("button", { name: "実測を保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("実測を保存しました");
  await page.getByLabel("売上確認時刻").fill(time);
  await page.getByLabel("POS累計売上（円）").fill(total);
  if (reset) await page.getByLabel("累計リセットを確認した").check();
  await page.getByRole("button", { name: "売上を保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("POS累計");
  await nav(page, "ホーム");
  await expect(page.getByRole("img", { name: /空室数の実測/ })).toBeVisible();
}
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-31T13:00:00+09:00") });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
});
test("巻き戻し後のホーム・予測・分析から未来のPOS・実測・モデルを除外し元記録は保持", async ({
  page,
}) => {
  test.setTimeout(90000);
  await applyTime(page, "2026-10-31T18:00");
  await saveInput(page, "18:00", "10", "100000");
  await applyTime(page, "2026-10-31T18:30");
  await saveInput(page, "18:30", "8", "90000", true);
  await applyTime(page, "2026-10-31T23:30");
  await saveInput(page, "23:30", "0", "120000");
  await page.evaluate(
    async (name) =>
      await new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open(name);
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const tx = db.transaction(["models", "settings"], "readwrite");
          const request = tx.objectStore("models").get("prior-v1");
          request.onsuccess = () => {
            tx.objectStore("models").put({
              ...request.result,
              id: "future-trained",
              kind: "ridge",
              createdAt: "2026-10-31T14:30:00.000Z",
              trainedThrough: "2026-10-31",
              weights: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
              samples: 100,
              mae: 1,
              rmse: 1,
              accepted: true,
            });
            const settings = tx.objectStore("settings").get("app");
            settings.onsuccess = () =>
              tx
                .objectStore("settings")
                .put({ ...settings.result, modelId: "future-trained" });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    TEST_DB_NAME,
  );
  await applyTime(page, "2026-10-31T18:35");
  const sales = page.locator(".stat").nth(3);
  await expect(sales).toContainText("¥90,000");
  await expect(sales).toContainText("18:30");
  await expect(sales).not.toContainText("23:30");
  await expect(page.locator(".stat.featured .stat-value")).toContainText("8");
  await expect(page.getByRole("img", { name: /空室数の実測/ })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await readTable(page, "forecasts")).filter((f) =>
          String(f.createdAt).startsWith("2026-10-31T09:35"),
        ).length,
    )
    .toBeGreaterThan(0);
  const current = (await readTable(page, "forecasts")).filter((f) =>
    String(f.createdAt).startsWith("2026-10-31T09:35"),
  );
  expect(current.every((f) => f.modelId === "prior-v1")).toBe(true);
  await nav(page, "AI分析");
  await expect(
    page.locator(".stat").nth(2).locator(".stat-value"),
  ).toContainText("2");
  await expect(page.locator(".model-summary")).toContainText(
    "経験則・統計ベースライン",
  );
  await expect(
    page.getByRole("row").filter({ hasText: "2026-10-31 23:30" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "モデルを比較・更新", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await readTable(page, "models")).filter(
          (m) =>
            String(m.createdAt).startsWith("2026-10-31T09:35") &&
            m.kind === "ridge",
        ).length,
    )
    .toBe(1);
  const attempted = (await readTable(page, "models")).find(
    (m) =>
      String(m.createdAt).startsWith("2026-10-31T09:35") && m.kind === "ridge",
  );
  expect(attempted?.samples).toBe(2);
  expect(await readTable(page, "pos")).toHaveLength(3);
  expect(await readTable(page, "observations")).toHaveLength(3);
  await nav(page, "データ入力");
  const posRows = page.getByRole("row").filter({
    has: page.getByRole("rowheader", {
      name: "2026-10-31 18:30",
      exact: true,
    }),
  });
  await expect(posRows.filter({ hasText: "¥90,000" })).toContainText(
    "—（不明）",
  );
  await applyTime(page, "2026-10-31T17:59");
  await expect(page.locator(".stat.featured .stat-value")).toContainText("—");
  await expect(
    page.locator(".stat").nth(3).locator(".stat-value"),
  ).toContainText("—");
  await expect(page.locator(".stat").nth(3)).not.toContainText(
    "手入力・リセットあり",
  );
  await expect(page.locator(".recharts-dot")).toHaveCount(0);
  await nav(page, "AI分析");
  await expect(
    page.locator(".stat").nth(2).locator(".stat-value"),
  ).toContainText("0");
  await expect(
    page.getByText("比較データがありません", { exact: true }),
  ).toBeVisible();
  expect(await readTable(page, "pos")).toHaveLength(3);
});
test("データ入力と延長判断で不正な空室数の補助表示と退室予定上限を未確定にする", async ({
  page,
}) => {
  for (const screen of ["データ入力", "AI延長判断"]) {
    await nav(page, screen);
    const vacant = page.getByLabel(
      screen === "データ入力" ? "空室数（室）" : "現在の空室数（室）",
      { exact: true },
    );
    const departures = page.getByLabel("今後30分以内の退室予定（室）");
    for (const value of ["47", "-1", "1.5", ""]) {
      await vacant.fill(value);
      await expect(
        page.getByText("使用中室数は未確定（空室数は0〜46の整数）", {
          exact: true,
        }),
      ).toBeVisible();
      expect(await departures.getAttribute("max")).toBeNull();
      await expect(page.getByText(/使用中 (−1|-1|47|44\.5)室以下/)).toHaveCount(
        0,
      );
    }
    for (const [value, capacity] of [
      ["0", "46"],
      ["46", "0"],
      ["10", "36"],
    ]) {
      await vacant.fill(value);
      await expect(
        page.getByText(`使用中 ${capacity}室以下`, { exact: true }),
      ).toBeVisible();
      await expect(departures).toHaveAttribute("max", capacity);
    }
  }
});
test("仮想時計は再読み込みしても18:32から進み、日時再適用だけが18:30へ戻る", async ({
  page,
}) => {
  await applyTime(page, "2026-10-31T18:30");
  await page.clock.fastForward(120000);
  await expect(page.locator(".live-clock")).toContainText("18:32");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
  ).toBeVisible();
  await expect(page.locator(".live-clock")).toContainText("18:32");
  await page.clock.fastForward(60000);
  await expect(page.locator(".live-clock")).toContainText("18:33");
  await applyTime(page, "2026-10-31T18:30");
  await expect(page.locator(".live-clock")).toContainText("18:30");
  await page
    .getByRole("button", { name: "通常モードに戻す", exact: true })
    .click();
  await expect(page.locator(".live-clock")).toContainText("13:03");
});
