import {
  rateSchema,
  drinkRateSchema,
  type Rate,
  type DrinkRates,
  type Plan,
} from "./schema";
import { applyConfirmedRateRules } from "./confirmed-rate-rules";
export interface RateImport {
  rates: Rate[];
  drinks: DrinkRates | null;
}
export function parseStoreSheet(
  matrix: unknown[][],
  current: Rate[],
): RateImport | null {
  if (
    !matrix.some(
      (row) =>
        String(row[0]).includes("受付可能時間") && String(row[1]) === "プラン",
    )
  )
    return null;
  const rates: Rate[] = [];
  const drinks: Partial<DrinkRates> = {};
  const notes = matrix
    .filter((row) => String(row[0]).startsWith("注記"))
    .map((row) => String(row[0]));
  const names: Record<string, Plan> = {
    "3時間パック": "pack",
    フリータイム: "free",
    深夜フリー: "late",
    ZEROカラ: "zero",
    まふ: "mafu",
  };
  const drinkKeys: Record<string, keyof DrinkRates> = {
    ドリンクバー: "bar",
    専用ドリンクバー: "zeroBar",
    プレミアムコース: "premium",
    スタンダードコース: "standard",
    レモンサワーコース: "lemon",
  };
  for (const row of matrix) {
    const [range, label, price, note] = row;
    const time = String(range ?? "").match(
      /^(\d{1,2}):(\d{2})[〜～~](\d{1,2}):(\d{2})$/,
    );
    if (time && typeof price === "number") {
      const start = Number(time[1]) * 60 + Number(time[2]);
      let end = Number(time[3]) * 60 + Number(time[4]);
      const plan =
        label === "30分"
          ? start < 1080
            ? "day"
            : "night"
          : names[String(label)];
      if (!plan)
        throw new Error(`不明なプラン「${String(label)}」は自動取込できません`);
      const base = current.find((r) => r.plan === plan);
      if (!base)
        throw new Error(`${String(label)}の基本条件を先に登録してください`);
      // The 18:00 price switch belongs to the night band; admission and billing remain independent.
      if (plan === "day" && end === 1080) end = 1079;
      const text = String(note ?? "");
      const endMatch = text.match(/翌(\d{1,2}):(\d{2})/);
      const endMinute = endMatch
        ? 1440 + Number(endMatch[1]) * 60 + Number(endMatch[2])
        : base.endMinute;
      const specialDrinks =
        plan === "mafu" && text.includes("ドリンクバー無料")
          ? { ...base.specialDrinks, bar: 0 }
          : base.specialDrinks;
      rates.push(
        applyConfirmedRateRules(
          rateSchema.parse({
            ...base,
            price,
            start,
            end,
            endMinute,
            specialDrinks,
            confirmed: false,
            note: `料金表.xlsxの記載：${text}${plan === "mafu" ? " / " + (notes.find((n) => n.includes("まふは飲み放題")) ?? "コース金額は店舗確認済み") : ""} / 取込後の条件確認待ち。期間は現在の設定を保持。`,
          }),
        ),
      );
    }
    const key = drinkKeys[String(label)];
    if (key && typeof price === "number") {
      drinks[key] = price;
      if (
        ["premium", "standard", "lemon"].includes(key) &&
        typeof note === "number"
      )
        drinks[`${key}Flat` as keyof DrinkRates] = note;
    }
  }
  if (rates.length !== 7 || new Set(rates.map((r) => r.plan)).size !== 7)
    throw new Error("料金表から7プランを一意に読み取れませんでした");
  return { rates, drinks: drinkRateSchema.parse(drinks) };
}
