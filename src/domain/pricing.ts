import type { Plan, Rate, Drink, DrinkRates } from "./schema";
import { jst } from "./time";
import rateSource from "./rate-source.json";
import { applyConfirmedRateRules } from "./confirmed-rate-rules";
export const planNames: Record<Plan, string> = {
  day: "昼30分",
  pack: "3時間パック",
  night: "夜30分",
  free: "夜フリータイム",
  late: "深夜フリー",
  zero: "ZEROカラ",
  mafu: "まふ",
  morning: "朝うた",
};
export const drinkNames: Record<Drink, string> = {
  bar: "通常ドリンクバー",
  zeroBar: "ZERO専用ドリンクバー",
  premium: "プレミアム飲み放題",
  standard: "スタンダード飲み放題",
  lemon: "レモンサワー飲み放題",
  none: "なし（適用確認済み）",
};
export function initialRates(): Rate[] {
  const specs: [
    Plan,
    number,
    number,
    number,
    "per30" | "flat",
    number | null,
    boolean,
  ][] = [
    ["day", 363, 720, 1079, "per30", null, true],
    ["pack", 2068, 720, 1020, "flat", 180, true],
    ["night", 660, 1080, 1380, "per30", null, true],
    ["free", 3850, 1020, 1319, "flat", null, true],
    ["late", 3278, 1320, 1380, "flat", null, false],
    ["zero", 55, 720, 1259, "per30", null, false],
    ["mafu", 1650, 1080, 1380, "flat", null, true],
  ];
  return specs.map(
    ([plan, _price, start, end, mode, maxMinutes, confirmed]) => {
      const source = rateSource.rooms.find((row) => row.plan === plan);
      if (!source) throw new Error(`初期Excelデータに${plan}がありません`);
      const until = source.note.match(/翌(\d{1,2}):(\d{2})/);
      return applyConfirmedRateRules({
        id: `initial-${plan}`,
        plan,
        name: planNames[plan],
        price: source.price,
        from: "2026-10-01",
        to: "2026-10-31",
        start,
        end,
        billingStart: start,
        billingEnd: plan === "day" ? 1080 : plan === "night" ? 1380 : end + 1,
        crossing: "unknown",
        mode,
        maxMinutes,
        endMinute: until
          ? 1440 + Number(until[1]) * 60 + Number(until[2])
          : null,
        confirmed,
        minPeople: plan === "zero" || plan === "mafu" ? 2 : 1,
        note: `料金表.xlsxの記載：${source.note} / ${confirmed ? "金額をExcelと照合済み。" : "資格・利用終了条件・ドリンク条件を店舗で確認してください。"}${plan === "mafu" ? " / " + rateSource.mafuCourseNote : ""}`,
        extension: plan === "day" || plan === "night" ? "regular" : "unknown",
        extensionPer30: null,
        allowedDrinks:
          plan === "zero"
            ? ["zeroBar"]
            : ["bar", "premium", "standard", "lemon"],
        specialDrinks:
          plan === "mafu" && source.note.includes("ドリンクバー無料")
            ? { bar: 0 }
            : null,
        clarificationVersion: "",
      });
    },
  );
}
export interface QuoteInput {
  start: string;
  minutes: number;
  people: number;
  plan: Plan;
  drink: Drink;
  membership: boolean;
  eligible: boolean;
}
export interface Quote {
  known: boolean;
  total: number;
  room: number;
  drink: number;
  issues: string[];
  plan: Plan;
}
const bad = (plan: Plan, ...issues: string[]): Quote => ({
  known: false,
  total: 0,
  room: 0,
  drink: 0,
  issues,
  plan,
});
export function activeRate(
  rates: Rate[],
  plan: Plan,
  date: string,
): Rate | undefined {
  const matches = rates.filter(
    (r) => r.plan === plan && r.from <= date && r.to >= date,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
function roomSlices(
  rates: Rate[],
  start: string,
  minutes: number,
): number | null {
  let total = 0;
  for (let offset = 0; offset < minutes; offset += 30) {
    const blockStart = new Date(start).getTime() + offset * 60000;
    const match = (time: number) => {
      const t = jst(new Date(time));
      const found = rates.filter(
        (r) =>
          ["day", "night", "morning"].includes(r.plan) &&
          r.from <= t.date &&
          r.to >= t.date &&
          r.billingStart <= t.minute &&
          r.billingEnd > t.minute,
      );
      return found.length === 1 && found[0].confirmed ? found[0] : null;
    };
    const first = match(blockStart),
      last = match(blockStart + 30 * 60000 - 1);
    if (!first || !last) return null;
    if (first.id === last.id) {
      total += first.price;
      continue;
    }
    if (first.crossing === "unknown") return null;
    if (first.crossing === "start") {
      total += first.price;
      continue;
    }
    const parts: number[] = [];
    for (let minute = 0; minute < 30; minute++) {
      const band = match(blockStart + minute * 60000);
      if (!band) return null;
      parts.push(band.price);
    }
    total +=
      first.crossing === "higher"
        ? Math.max(...parts)
        : parts.reduce((sum, n) => sum + n, 0) / 30;
  }
  return Math.ceil(total);
}
export function quote(
  input: QuoteInput,
  rates: Rate[],
  drinks: DrinkRates,
  extension = false,
): Quote {
  const { plan, people, minutes, drink } = input;
  const t = jst(input.start);
  if (
    !Number.isSafeInteger(people) ||
    people < 1 ||
    !Number.isSafeInteger(minutes) ||
    minutes < 30 ||
    minutes % 30
  )
    return bad(plan, "人数・30分単位の利用時間を確認してください");
  if ((plan === "zero" || plan === "mafu") && people < 2)
    return bad(plan, "まふ・ZEROカラは2人以上が対象です");
  if (!input.membership) return bad(plan, "会員料金の対象資格が未確認です");
  const r = activeRate(rates, plan, t.date);
  if (!r)
    return bad(plan, "有効な料金がないか、料金の有効期間が重複しています");
  if (people < r.minPeople)
    return bad(plan, `${r.name}は${r.minPeople}人以上が対象です`);
  if (!r.confirmed)
    return bad(plan, "未確認の料金規則があります。設定で確認してください");
  if (!input.eligible) return bad(plan, "プラン適用資格が未確認です");
  if (!extension && (t.minute < r.start || t.minute > r.end))
    return bad(plan, "プランの受付時間外です");
  if (!extension && r.maxMinutes !== null && minutes > r.maxMinutes)
    return bad(plan, "プランの利用時間を超えています");
  if (!extension && r.endMinute !== null && t.minute + minutes > r.endMinute)
    return bad(plan, "プランの利用終了時刻を超えています");
  if (!r.allowedDrinks.includes(drink))
    return bad(plan, "このプランのドリンク条件を確認してください");
  if (extension && r.extension === "unknown" && r.extensionPer30 === null)
    return bad(plan, "特別プランの延長料金が未登録です");
  let room: number;
  if (extension && r.extensionPer30 !== null)
    room = r.extensionPer30 * (minutes / 30);
  else if (
    plan === "day" ||
    plan === "night" ||
    plan === "morning" ||
    extension
  ) {
    const sum = roomSlices(rates, input.start, minutes);
    if (sum === null)
      return bad(
        plan,
        "時間帯料金の未登録・重複、または切替を跨ぐ30分の端数規則が未確認です",
      );
    room = sum;
  } else room = r.price * (r.mode === "per30" ? minutes / 30 : 1);
  let drinkPrice = 0;
  if (
    (plan === "mafu" || plan === "zero") &&
    !(plan === "zero" && drink === "zeroBar") &&
    r.specialDrinks?.[drink] === undefined
  )
    return bad(plan, "特別プランのドリンク料金は未登録です");
  if (!extension && (drink === "bar" || drink === "zeroBar"))
    drinkPrice = drinks[drink];
  if (drink === "premium" || drink === "standard" || drink === "lemon") {
    if ((plan === "mafu" || plan === "zero") && r.specialDrinks) {
      const special = r.specialDrinks[drink];
      if (special === undefined) return bad(plan, "コース別料金が未登録です");
      drinkPrice = special;
    } else
      drinkPrice =
        !extension && r.mode === "flat" && plan !== "pack"
          ? drinks[`${drink}Flat`]
          : (drinks[drink] * minutes) / 30;
  }
  if (
    (plan === "mafu" || plan === "zero") &&
    r.specialDrinks?.[drink] !== undefined
  )
    drinkPrice = r.specialDrinks[drink];
  return {
    known: true,
    total: (room + drinkPrice) * people,
    room: room * people,
    drink: drinkPrice * people,
    issues: [],
    plan,
  };
}
export function cheapest(
  input: Omit<QuoteInput, "plan"> & { eligibleSpecialPlans?: Plan[] },
  rates: Rate[],
  drinks: DrinkRates,
): Quote {
  const quotes = Object.keys(planNames)
    .filter(
      (plan) =>
        !["zero", "mafu"].includes(plan) ||
        input.eligibleSpecialPlans?.includes(plan as Plan),
    )
    .map((plan) => quote({ ...input, plan: plan as Plan }, rates, drinks))
    .filter((v) => v.known);
  return (
    quotes.sort((a, b) => a.total - b.total)[0] ??
    bad("day", "適用条件を確認できるプランがありません")
  );
}
