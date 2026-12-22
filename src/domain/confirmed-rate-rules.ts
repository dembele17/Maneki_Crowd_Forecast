import type { Rate } from "./schema";

// Store confirmation supplied by the user overrides the conflicting workbook text.
// Keep rate-source.json and the original workbook unchanged as source evidence.
export const RATE_CLARIFICATION_VERSION =
  "store-confirmed-2026-10-30-additional";
export const MAFU_COURSE_ADDONS = { standard: 1320, premium: 1650 };

export function applyConfirmedRateRules(rate: Rate): Rate {
  if (rate.plan !== "free" && rate.plan !== "mafu") return rate;
  const note = rate.note
    .replace(/受付18:00と備考17:00が不一致。要確認。/g, "")
    .replace(/コース金額が総額か追加額か未確認。通常料金を流用しない。/g, "")
    .replace(
      /店舗確認済み：まふのコース料金は室料込み総額。[^/]*室料を重ねて加算しない。/g,
      "",
    )
    .replace(/\s*\/\s*\/\s*/g, " / ")
    .replace(/\s*\/\s*$/, "");
  const confirmation =
    rate.plan === "free"
      ? "店舗確認済み：受付開始17:00（2026-10-30）。Excelの受付欄18:00より店舗確認を優先。"
      : "店舗確認済み：まふのコース料金は室料への追加料金。スタンダード1,320円／プレミアム1,650円（1名・2026-10-30）。";
  return {
    ...rate,
    ...(rate.plan === "free"
      ? { start: 1020 }
      : {
          specialDrinks: { ...rate.specialDrinks, ...MAFU_COURSE_ADDONS },
        }),
    clarificationVersion: RATE_CLARIFICATION_VERSION,
    note: note.includes(confirmation) ? note : `${note} / ${confirmation}`,
  };
}
