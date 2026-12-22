import { it, expect } from "vitest";
import { initialRates, quote, cheapest } from "../src/domain/pricing";
import { defaultSettings } from "../src/data/db";
import { copyPreviousMonth } from "../src/data/rates";
const rates = initialRates();
const drinks = defaultSettings.drinks;
const input = {
  start: "2026-10-31T17:30:00+09:00",
  minutes: 60,
  people: 2,
  plan: "day" as const,
  drink: "bar" as const,
  membership: true,
  eligible: true,
};
it("18時に室料が切り替わりドリンクバーは1回のみ", () => {
  expect(quote(input, rates, drinks).total).toBe((363 + 660 + 680) * 2);
  expect(quote(input, rates, drinks, true).total).toBe((363 + 660) * 2);
});
it("夜2人・スタンダード30分延長は2420円", () => {
  expect(
    quote(
      {
        ...input,
        start: "2026-10-31T20:00:00+09:00",
        minutes: 30,
        plan: "night",
        drink: "standard",
      },
      rates,
      drinks,
      true,
    ).total,
  ).toBe(2420);
});
it("特別条件・23時以降・期限切れを推測しない", () => {
  for (const patch of [
    { plan: "mafu", people: 1 },
    { plan: "zero", people: 1 },
    { start: "2026-10-31T23:00:00+09:00" },
    { start: "2026-11-07T13:00:00+09:00" },
  ])
    expect(
      quote({ ...input, ...patch } as typeof input, rates, drinks).known,
    ).toBe(false);
});
it("新規料金は適用可能な最安プラン", () => {
  expect(
    cheapest(
      { ...input, start: "2026-10-31T13:00:00+09:00", minutes: 180 },
      rates,
      drinks,
    ).plan,
  ).toBe("pack");
});
it("前月コピーは期間を更新し確認待ちにする", () => {
  const next = copyPreviousMonth(rates, "2026-11");
  expect(next).toHaveLength(7);
  expect(next[0].to).toBe("2026-11-30");
  expect(next[0].confirmed).toBe(false);
});
it("30分途中の料金帯跨ぎは推測せず、登録した端数規則を適用", () => {
  const crossing = {
    ...input,
    start: "2026-10-31T17:45:00+09:00",
    minutes: 30,
    drink: "bar" as const,
  };
  expect(quote(crossing, rates, drinks, true).known).toBe(false);
  expect(
    quote(
      crossing,
      rates.map((r) => ({ ...r, crossing: "higher" as const })),
      drinks,
      true,
    ).room,
  ).toBe(1320);
  expect(
    quote(
      crossing,
      rates.map((r) => ({ ...r, crossing: "prorate" as const })),
      drinks,
      true,
    ).room,
  ).toBe(1024);
});
it("まふの専用ドリンクがない場合は通常料金を流用しない", () => {
  const special = rates.map((r) =>
    r.plan === "mafu"
      ? {
          ...r,
          confirmed: true,
          allowedDrinks: ["bar", "standard"] as const,
          specialDrinks: { standard: 2750 },
        }
      : r,
  );
  const maf = {
    ...input,
    start: "2026-10-31T19:00:00+09:00",
    plan: "mafu" as const,
    minutes: 120,
  };
  expect(
    quote(
      maf,
      special.map((r) => ({ ...r, allowedDrinks: [...r.allowedDrinks] })),
      drinks,
    ).known,
  ).toBe(false);
  expect(
    quote(
      { ...maf, drink: "standard" },
      special.map((r) => ({ ...r, allowedDrinks: [...r.allowedDrinks] })),
      drinks,
    ).total,
  ).toBe((1650 + 2750) * 2);
});
it("夜フリーは17時から受付し、通常30分料金の18時切替は維持", () => {
  const guest = {
    ...input,
    plan: "free" as const,
    minutes: 60,
    start: "2026-10-31T17:00:00+09:00",
  };
  expect(
    quote({ ...guest, start: "2026-10-31T16:59:00+09:00" }, rates, drinks)
      .known,
  ).toBe(false);
  expect(quote(guest, rates, drinks).total).toBe((3850 + 680) * 2);
  expect(rates.find((r) => r.plan === "free")?.start).toBe(1020);
  expect(rates.find((r) => r.plan === "night")?.billingStart).toBe(1080);
});
it("まふは室料＋専用コース追加料金を人数分計算する", () => {
  const guest = {
    ...input,
    plan: "mafu" as const,
    minutes: 120,
    start: "2026-10-31T19:00:00+09:00",
  };
  for (const [drink, perPerson] of [
    ["standard", 1320],
    ["premium", 1650],
  ] as const) {
    const result = quote({ ...guest, drink }, rates, drinks);
    expect(result.known).toBe(true);
    expect(result.total).toBe((1650 + perPerson) * 2);
    expect(result.room).toBe(1650 * 2);
    expect(result.drink).toBe(perPerson * 2);
    expect(quote({ ...guest, drink, people: 7 }, rates, drinks).total).toBe(
      (1650 + perPerson) * 7,
    );
  }
  expect(quote(guest, rates, drinks).total).toBe(1650 * 2);
  expect(quote({ ...guest, drink: "lemon" }, rates, drinks).known).toBe(false);
  expect(
    quote({ ...guest, drink: "standard", people: 1 }, rates, drinks).known,
  ).toBe(false);
  expect(
    quote({ ...guest, drink: "standard", eligible: false }, rates, drinks)
      .known,
  ).toBe(false);
});
it("学生等の未確認資格を一般需要の最安料金へ無条件に使わない", () => {
  const available = rates.map((r) =>
    r.plan === "mafu" ? { ...r, confirmed: true } : r,
  );
  const guest = { ...input, start: "2026-10-31T19:00:00+09:00", minutes: 120 };
  expect(cheapest(guest, available, drinks).plan).toBe("night");
  expect(
    cheapest({ ...guest, eligibleSpecialPlans: ["mafu"] }, available, drinks)
      .plan,
  ).toBe("mafu");
});
