import { it, expect, afterEach } from "vitest";
import { Store } from "../src/data/db";
import { initialize, saveRates } from "../src/data/rates";
import { migrateConfirmedRateRules } from "../src/data/rate-rule-migration";
import { initialRates, quote } from "../src/domain/pricing";
import { RATE_CLARIFICATION_VERSION } from "../src/domain/confirmed-rate-rules";
import { exportBackup, restoreBackup } from "../src/data/backup";
const store = new Store("test-confirmed-rate-rules");
afterEach(async () => {
  await Promise.all(store.tables.map((t) => t.clear()));
});
async function seedLegacy() {
  await initialize(store);
  const free = initialRates().find((r) => r.plan === "free")!;
  const mafu = initialRates().find((r) => r.plan === "mafu")!;
  const freeBefore = {
    ...free,
    start: 1080,
    clarificationVersion: "",
    note: "受付18:00と備考17:00が不一致。要確認。",
    confirmed: false,
  };
  const mafuBefore = {
    ...mafu,
    clarificationVersion: "",
    note: "コース金額が総額か追加額か未確認。通常料金を流用しない。",
    confirmed: false,
  };
  await store.rates.bulkPut([freeBefore, mafuBefore]);
  return { freeBefore, mafuBefore };
}
it("既存の料金を起動時に補正し、変更前後と店舗確認を監査に残す", async () => {
  const { freeBefore } = await seedLegacy();
  await initialize(store);
  const free = await store.rates.get(freeBefore.id);
  const mafu = await store.rates.get("initial-mafu");
  expect(free?.start).toBe(1020);
  expect(free?.clarificationVersion).toBe(RATE_CLARIFICATION_VERSION);
  expect(free?.confirmed).toBe(false);
  expect(mafu?.specialDrinks).toEqual({
    bar: 0,
    standard: 1320,
    premium: 1650,
  });
  expect(
    (await store.audit.toArray()).filter(
      (a) => a.action === "店舗確認済み料金規則を反映",
    ),
  ).toHaveLength(2);
  expect(
    (await store.audit.toArray()).some(
      (a) =>
        a.action === "店舗確認済み料金規則を反映" &&
        (a.before as { start: number }).start === 1080 &&
        (a.after as { start: number }).start === 1020,
    ),
  ).toBe(true);
});
it("一度補正した後のスタッフ編集は次回起動で上書きしない", async () => {
  await seedLegacy();
  await migrateConfirmedRateRules(store);
  const mafu = (await store.rates.get("initial-mafu"))!;
  await saveRates(
    [{ ...mafu, specialDrinks: { bar: 0, standard: 1400, premium: 1700 } }],
    store,
  );
  expect(await migrateConfirmedRateRules(store)).toBe(0);
  expect((await store.rates.get(mafu.id))?.specialDrinks?.standard).toBe(1400);
});
it("旧バックアップの復元にも反映し、追加料金設定をバックアップ往復で保持", async () => {
  await seedLegacy();
  const old = await exportBackup(store);
  await restoreBackup(old, store);
  expect((await store.rates.get("initial-free"))?.start).toBe(1020);
  const mafu = (await store.rates.get("initial-mafu"))!;
  await saveRates([{ ...mafu, confirmed: true }], store);
  const updated = await exportBackup(store);
  await restoreBackup(updated, store);
  const result = quote(
    {
      start: "2026-10-31T19:00:00+09:00",
      minutes: 120,
      people: 2,
      plan: "mafu",
      drink: "standard",
      membership: true,
      eligible: true,
    },
    await store.rates.toArray(),
    (await store.settings.get("app"))!.drinks,
  );
  expect(result.known).toBe(true);
  expect(result.total).toBe(5940);
});
it("訂正前の総額設定が保存されていても追加料金へ移行し、古い説明を残さない", async () => {
  await initialize(store);
  const mafu = initialRates().find((r) => r.plan === "mafu")!;
  const previous = {
    ...mafu,
    specialDrinks: { bar: 0 },
    courseTotals: { standard: 1320, premium: 1650 },
    clarificationVersion: "store-confirmed-2026-10-30",
    note: "店舗確認済み：まふのコース料金は室料込み総額。スタンダード1,320円／プレミアム1,650円（1名・2026-10-30）。室料を重ねて加算しない。",
  };
  await store.rates.put(previous);
  await initialize(store);
  const corrected = (await store.rates.get(mafu.id))!;
  expect(corrected).not.toHaveProperty("courseTotals");
  expect(corrected.note).not.toContain("室料込み総額");
  expect(corrected.specialDrinks?.standard).toBe(1320);
  const result = quote(
    {
      start: "2026-10-31T19:00:00+09:00",
      minutes: 120,
      people: 2,
      plan: "mafu",
      drink: "premium",
      membership: true,
      eligible: true,
    },
    await store.rates.toArray(),
    (await store.settings.get("app"))!.drinks,
  );
  expect(result.total).toBe(6600);
});
