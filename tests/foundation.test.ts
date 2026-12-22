import { describe, it, expect, afterEach } from "vitest";
import { observationSchema } from "../src/domain/schema";
import { Store, saveObservation, savePos, posIncrements } from "../src/data/db";
import { latestSunday, at, inHours } from "../src/domain/time";
const store = new Store("test-foundation");
afterEach(async () => {
  await Promise.all(store.tables.map((t) => t.clear()));
});
const base = {
  id: "a",
  at: "2026-10-31T12:00:00+09:00",
  vacant: 10,
  departures: 4,
  source: "manual" as const,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};
describe("入力・永続化", () => {
  it("46室と退室予定・曜日・30分間隔を検証", () => {
    expect(observationSchema.safeParse(base).success).toBe(true);
    for (const patch of [
      { vacant: 47 },
      { vacant: -1 },
      { vacant: 45, departures: 2 },
      { at: "2026-10-30T12:00:00+09:00" },
      { at: "2026-10-31T12:01:00+09:00" },
    ])
      expect(observationSchema.safeParse({ ...base, ...patch }).success).toBe(
        false,
      );
  });
  it("過去修正の前後を保持し欠測を埋めない", async () => {
    await saveObservation(base, store);
    await saveObservation({ ...base, vacant: 9 }, store);
    expect(await store.observations.count()).toBe(1);
    const logs = await store.audit.toArray();
    expect(
      logs.some((v) => (v.before as { vacant: number })?.vacant === 10),
    ).toBe(true);
  });
  it("累計減少は確認必須・リセット差分は欠測", async () => {
    const p = {
      id: "p",
      at: base.at,
      total: 10000,
      reset: false,
      createdAt: base.createdAt,
      updatedAt: base.updatedAt,
    };
    await savePos(p, store);
    await expect(
      savePos(
        { ...p, id: "q", at: "2026-10-31T13:00:00+09:00", total: 100 },
        store,
      ),
    ).rejects.toThrow("リセット");
    await savePos(
      {
        ...p,
        id: "q",
        at: "2026-10-31T13:00:00+09:00",
        total: 100,
        reset: true,
      },
      store,
    );
    expect(posIncrements(await store.pos.toArray())[1].amount).toBeNull();
  });
  it("JSTで日曜・営業時間を判定", () => {
    expect(latestSunday(at("2026-11-01", "00:00"))).toBe("2026-11-01");
    expect(latestSunday(at("2026-10-31", "23:59"))).toBe("2026-10-25");
    expect(inHours(at("2026-10-31", "23:00"))).toBe(true);
  });
});
