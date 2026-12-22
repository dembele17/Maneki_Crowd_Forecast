import { Store } from "./db";
import { TEST_DB_NAME, type RunMode } from "../domain/environment";
import { hm, jst } from "../domain/time";
const SESSION_KEY = "maneki-run-session-v1";
const RESET_KEY = "maneki-reset-test-data-v1";
export interface RunSelection {
  mode: RunMode;
  virtualAt: string;
  realStartedAt?: number;
}
export function localDateTime(date: Date) {
  const t = jst(date);
  return `${t.date}T${hm(t.minute)}`;
}
export function parseVirtualDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))
    throw new Error("仮想日時を指定してください");
  const date = new Date(`${value}:00+09:00`);
  if (!Number.isFinite(date.getTime()) || localDateTime(date) !== value)
    throw new Error("仮想日時が不正です");
  return date;
}
export function readRunSelection(
  storage: Storage,
  now = new Date(),
): RunSelection {
  const text = storage.getItem(SESSION_KEY);
  if (!text) return { mode: "production", virtualAt: now.toISOString() };
  const value = JSON.parse(text) as RunSelection;
  if (
    !["production", "test"].includes(value.mode) ||
    !Number.isFinite(Date.parse(value.virtualAt)) ||
    (value.realStartedAt !== undefined && !Number.isFinite(value.realStartedAt))
  )
    throw new Error("開発・検証モード設定が不正です");
  if (value.mode === "test" && value.realStartedAt === undefined) {
    // Old sessions did not retain elapsed time. Establish their anchor once,
    // without modifying either database or inferring time from future records.
    value.realStartedAt = now.getTime();
    storage.setItem(SESSION_KEY, JSON.stringify(value));
  }
  return value;
}
export function writeRunSelection(
  storage: Storage,
  mode: RunMode,
  virtualAt: Date,
  realNow = new Date(),
) {
  storage.setItem(
    SESSION_KEY,
    JSON.stringify({
      mode,
      virtualAt: virtualAt.toISOString(),
      realStartedAt: realNow.getTime(),
    }),
  );
}
export async function prepareRunSelection(
  storage: Storage,
): Promise<RunSelection> {
  const selection = readRunSelection(storage);
  if (storage.getItem(RESET_KEY) === "yes") {
    if (selection.mode !== "test")
      throw new Error("テストデータ削除はテストモードでのみ実行できます");
    // Executed on the new page before any subscriptions or workers are started.
    // Reloading first disposes the previous page's workers and DB connections.
    const sandbox = new Store(TEST_DB_NAME, { mode: "test" });
    await sandbox.delete();
    storage.removeItem(RESET_KEY);
  }
  return selection;
}
export function requestTestReset(storage: Storage, mode: RunMode) {
  if (mode !== "test") throw new Error("本番データは一括削除できません");
  storage.setItem(RESET_KEY, "yes");
}
