import { inHours } from "./time";
export type RunMode = "production" | "test";
export const PRODUCTION_DB_NAME = "maneki-local-v1";
export const TEST_DB_NAME = "maneki-test-v1";
export function aiAvailable(mode: RunMode, now: Date | string) {
  return mode === "test" || inHours(now);
}
export const HOURS_MESSAGE =
  "通常モードの受付制限AI・延長判断AIは土曜日12:00〜23:00のみ利用できます。";
