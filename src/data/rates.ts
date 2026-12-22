import Papa from "papaparse";
import { rateSchema, type Rate } from "../domain/schema";
import { initialRates } from "../domain/pricing";
import { audit, db, defaultSettings, type Store } from "./db";
import { uid, latestSunday } from "../domain/time";
import { parseStoreSheet, type RateImport } from "../domain/sheet-import";
import rateSource from "../domain/rate-source.json";
import { migrateConfirmedRateRules } from "./rate-rule-migration";
export async function saveRates(rates: Rate[], store: Store = db) {
  const parsed = rates.map((r) => rateSchema.parse(r));
  const existing = await store.rates.toArray();
  const final = [
    ...existing.filter((e) => !parsed.some((p) => p.id === e.id)),
    ...parsed,
  ];
  for (const r of final)
    if (
      final.some(
        (other) =>
          other.id !== r.id &&
          other.plan === r.plan &&
          other.from <= r.to &&
          other.to >= r.from,
      )
    )
      throw new Error(
        `${r.name}の有効期間が重複しています。期間を修正してください。`,
      );
  await store.transaction("rw", [store.rates, store.audit], async () => {
    for (const r of parsed) {
      const before = await store.rates.get(r.id);
      await store.rates.put(r);
      await audit(
        store,
        "rates",
        r.id,
        before ? "料金変更" : "料金登録",
        before,
        r,
      );
    }
  });
}
export async function initialize(store: Store = db) {
  await store.transaction(
    "rw",
    [store.rates, store.settings, store.models, store.audit],
    async () => {
      if (!(await store.settings.get("app"))) {
        await store.settings.add({
          ...defaultSettings,
          ...(store.mode === "test"
            ? { lastMaintenance: latestSunday(store.now()) }
            : {}),
        });
        await store.rates.bulkAdd(initialRates());
        await audit(
          store,
          "rates",
          "initial-workbook",
          "初期料金Excel取込",
          null,
          {
            filename: rateSource.filename,
            sha256: rateSource.sha256,
            plans: 7,
            drinks: rateSource.drinks,
          },
        );
        await store.models.add({
          id: "prior-v1",
          createdAt: store.now().toISOString(),
          kind: "prior",
          weights: [],
          samples: 0,
          mae: null,
          rmse: null,
          baselineMae: null,
          accepted: true,
          reason: "スタッフ経験則を事前知識として使用。未学習。",
          trainedThrough: "",
          validationWeeks: [],
        });
      }
      await migrateConfirmedRateRules(store);
    },
  );
}
export function rateCsv(rates: Rate[]) {
  return (
    "\uFEFF" +
    Papa.unparse(
      rates.map((r) => ({
        プラン: r.plan,
        料金: r.price,
        開始: r.start,
        終了: r.end,
        有効開始: r.from,
        有効終了: r.to,
        確認済み: r.confirmed ? "yes" : "no",
        備考: r.note,
      })),
    )
  );
}
export async function previewRateImport(
  file: File,
  current: Rate[],
): Promise<RateImport> {
  let rows: Record<string, unknown>[];
  if (/\.xlsx$/i.test(file.name)) {
    const readXlsxFile = (await import("read-excel-file")).default;
    const matrix = await readXlsxFile(file);
    if (matrix.length < 2) throw new Error("料金データがありません");
    const supplied = parseStoreSheet(matrix, current);
    if (supplied) return supplied;
    const headers = matrix[0].map((v) => String(v ?? "").trim());
    rows = matrix
      .slice(1)
      .map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
  } else {
    const parsed = Papa.parse<Record<string, string>>(await file.text(), {
      header: true,
      skipEmptyLines: true,
      transformHeader: (v) => v.replace(/^\uFEFF/, "").trim(),
    });
    if (parsed.errors.length) throw new Error(parsed.errors[0].message);
    rows = parsed.data;
  }
  const result: Rate[] = [];
  for (const [i, row] of rows.entries()) {
    const plan = String(row["プラン"] ?? row.plan ?? "");
    const base =
      current.find((v) => v.plan === plan) ??
      initialRates().find((v) => v.plan === plan);
    if (!base)
      throw new Error(
        `${i + 2}行: プランはday/pack/night/free/late/zero/mafuで指定してください。取込テンプレートを参照。`,
      );
    const number = (key: string, alternative: string, fallback: number) => {
      const value = row[key] ?? row[alternative];
      return value === undefined || value === ""
        ? fallback
        : Number(String(value).replace(/[¥￥,円]/g, ""));
    };
    if (row["料金"] === undefined && row.price === undefined)
      throw new Error(`${i + 2}行: 料金列が必要です`);
    const from = String(row["有効開始"] ?? row.from ?? base.from);
    const to = String(row["有効終了"] ?? row.to ?? base.to);
    // Imported monetary values never certify unreviewed rules automatically.
    const rate = rateSchema.parse({
      ...base,
      id: from === base.from && to === base.to ? base.id : uid(),
      price: number("料金", "price", base.price),
      start: number("開始", "start", base.start),
      end: number("終了", "end", base.end),
      from,
      to,
      confirmed: false,
      note:
        String(row["備考"] ?? row.note ?? base.note) +
        " / インポート後の条件確認待ち",
    });
    if (result.some((v) => v.plan === rate.plan && v.from === rate.from))
      throw new Error(`${i + 2}行: 同一プランが重複しています`);
    result.push(rate);
  }
  if (!result.length) throw new Error("取り込む料金がありません");
  return { rates: result, drinks: null };
}
export async function saveRateImport(
  rates: Rate[],
  drinks: RateImport["drinks"],
  store: Store = db,
) {
  await store.transaction(
    "rw",
    [store.rates, store.settings, store.audit],
    async () => {
      await saveRates(rates, store);
      if (drinks) {
        const previous = await store.settings.get("app");
        if (!previous) throw new Error("アプリ設定がありません");
        const next = { ...previous, drinks };
        await store.settings.put(next);
        await audit(
          store,
          "settings",
          "app",
          "ドリンク料金Excel取込",
          previous,
          next,
        );
      }
    },
  );
}
export function copyPreviousMonth(rates: Rate[], month: string): Rate[] {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("対象月を指定してください");
  const date = new Date(`${month}-01T00:00:00Z`);
  const previous = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1),
  );
  const previousEnd = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 0),
  )
    .toISOString()
    .slice(0, 10);
  const end = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  )
    .toISOString()
    .slice(0, 10);
  const start = previous.toISOString().slice(0, 10);
  const source = rates.filter((r) => r.from <= previousEnd && r.to >= start);
  const selected = new Map(
    source.sort((a, b) => a.from.localeCompare(b.from)).map((r) => [r.plan, r]),
  );
  if (!selected.size) throw new Error("前月の料金表がありません");
  return [...selected.values()].map((r) => ({
    ...r,
    id: uid(),
    from: `${month}-01`,
    to: end,
    confirmed: false,
    note: r.note + " / 前月コピー・再確認待ち",
  }));
}
