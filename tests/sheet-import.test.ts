import { it, expect, afterEach } from "vitest";
import readXlsxFile from "read-excel-file/node";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parseStoreSheet } from "../src/domain/sheet-import";
import { initialRates } from "../src/domain/pricing";
import source from "../src/domain/rate-source.json";
import { Store } from "../src/data/db";
import { initialize, saveRateImport } from "../src/data/rates";
const store = new Store("test-source-workbook");
afterEach(async () => {
  await Promise.all(store.tables.map((t) => t.clear()));
});
it("提供Excelの7プラン・8ドリンク・未確定注記を原本と照合", async () => {
  const matrix = await readXlsxFile("料金表.xlsx");
  const imported = parseStoreSheet(matrix, initialRates())!;
  expect(imported.rates).toHaveLength(7);
  expect(imported.drinks?.standard).toBe(550);
  expect(imported.drinks?.standardFlat).toBe(2750);
  expect(imported.rates.find((r) => r.plan === "free")?.note).toContain(
    "店舗確認済み：受付開始17:00",
  );
  expect(imported.rates.find((r) => r.plan === "free")?.start).toBe(1020);
  expect(imported.rates.find((r) => r.plan === "free")?.endMinute).toBe(1740);
  expect(
    imported.rates.find((r) => r.plan === "mafu")?.specialDrinks?.bar,
  ).toBe(0);
  expect(
    imported.rates.find((r) => r.plan === "mafu")?.specialDrinks?.standard,
  ).toBe(1320);
  expect(imported.rates.find((r) => r.plan === "mafu")?.note).toContain(
    "1,320円",
  );
  expect(imported.rates.every((r) => !r.confirmed)).toBe(true);
  expect(
    createHash("sha256")
      .update(await readFile("料金表.xlsx"))
      .digest("hex"),
  ).toBe(source.sha256);
});
it("初期データに原本の価格と出典を保存し、再取込はドリンクと原子的に保存", async () => {
  await initialize(store);
  const matrix = await readXlsxFile("料金表.xlsx");
  const imported = parseStoreSheet(matrix, initialRates())!;
  await saveRateImport(
    imported.rates,
    { ...imported.drinks!, bar: 700 },
    store,
  );
  expect((await store.settings.get("app"))?.drinks.bar).toBe(700);
  expect((await store.rates.get("initial-day"))?.confirmed).toBe(false);
  const audits = await store.audit.toArray();
  expect(audits.some((a) => a.action === "初期料金Excel取込")).toBe(true);
  expect(audits.some((a) => a.action === "ドリンク料金Excel取込")).toBe(true);
});
