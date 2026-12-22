import { it, expect, afterEach } from "vitest";
import { Store, saveObservation, savePos } from "../src/data/db";
import { initialize } from "../src/data/rates";
import { forecast, train } from "../src/domain/forecast";
import {
  recommendAdmission,
  recommendExtension,
  extensionGate,
  type Context,
} from "../src/domain/optimization";
import {
  aiAvailable,
  PRODUCTION_DB_NAME,
  TEST_DB_NAME,
} from "../src/domain/environment";
import {
  exportBackup,
  restoreBackup,
  validateBackup,
  createSnapshot,
} from "../src/data/backup";
import { saveRestrictions, confirmExtension } from "../src/data/decisions";
import {
  readRunSelection,
  writeRunSelection,
  parseVirtualDate,
  requestTestReset,
  prepareRunSelection,
} from "../src/data/run-session";
import type { Observation, ExtensionInput } from "../src/domain/schema";
const virtual = new Date("2026-10-30T19:00:00+09:00");
const real = new Date("2026-10-31T19:00:00+09:00");
const production = new Store(PRODUCTION_DB_NAME, { now: () => new Date(real) });
const sandbox = new Store(TEST_DB_NAME, {
  mode: "test",
  now: () => new Date(virtual),
});
const observed = (date = virtual, id = "same"): Observation => ({
  id,
  at: date.toISOString(),
  vacant: 10,
  departures: 2,
  source: "manual",
  createdAt: date.toISOString(),
  updatedAt: date.toISOString(),
});
const input: ExtensionInput = {
  now: virtual.toISOString(),
  start: "2026-10-30T09:00:00.000Z",
  end: "2026-10-30T10:10:00.000Z",
  observedAt: virtual.toISOString(),
  people: 2,
  plan: "night",
  drink: "bar",
  minutes: 30,
  vacant: 10,
  membership: true,
  eligible: true,
};
const storage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, String(v)),
    removeItem: (k: string) => values.delete(k),
    clear: () => values.clear(),
    key: (i: number) => [...values.keys()][i] ?? null,
    get length() {
      return values.size;
    },
  } as Storage;
};
afterEach(async () => {
  production.close();
  sandbox.close();
  await production.delete();
  await sandbox.delete();
  await production.open();
  await sandbox.open();
});
it("本番とテストに同じ保存先を割り当てられない", () => {
  expect(() => new Store(PRODUCTION_DB_NAME, { mode: "test" })).toThrow(
    "保存先",
  );
  expect(() => new Store(TEST_DB_NAME)).toThrow("保存先");
});
it("通常モードの曜日・時間境界を守りテストでは任意日時を許可", () => {
  for (const [date, allowed] of [
    ["2026-10-31T11:59:00+09:00", false],
    ["2026-10-31T12:00:00+09:00", true],
    ["2026-10-31T23:00:00+09:00", true],
    ["2026-10-31T23:01:00+09:00", false],
    ["2026-11-01T13:00:00+09:00", false],
  ] as const) {
    expect(aiAvailable("production", date)).toBe(allowed);
    expect(aiAvailable("test", date)).toBe(true);
  }
});
it("平日・深夜の入力はテストだけに保存でき、46室の検証は維持", async () => {
  await Promise.all([initialize(production), initialize(sandbox)]);
  const night = new Date("2026-10-30T03:00:00+09:00");
  const record = observed(night);
  await expect(saveObservation(record, production)).rejects.toThrow();
  await saveObservation(record, sandbox);
  const pos = {
    id: "p",
    at: night.toISOString(),
    total: 100,
    reset: false,
    createdAt: night.toISOString(),
    updatedAt: night.toISOString(),
  };
  await expect(savePos(pos, production)).rejects.toThrow();
  await savePos(pos, sandbox);
  await expect(
    saveObservation(
      { ...record, id: "invalid", vacant: 45, departures: 2 },
      sandbox,
    ),
  ).rejects.toThrow();
  expect(await production.observations.count()).toBe(0);
  expect(await sandbox.observations.count()).toBe(1);
  expect(await production.pos.count()).toBe(0);
});
it("仮想日時で受付・延長・発行日時を判定し、10分前ルールはテストでも守る", async () => {
  await initialize(sandbox);
  const origin = observed();
  const settings = (await sandbox.settings.get("app"))!;
  const model = (await sandbox.models.get(settings.modelId))!;
  const prediction = forecast(origin, [origin], [], model, settings, virtual);
  expect(prediction.createdAt).toBe(virtual.toISOString());
  const ctx: Context = {
    mode: "test",
    now: virtual.toISOString(),
    origin,
    points: prediction.points,
    rates: await sandbox.rates.toArray(),
    settings,
  };
  expect(
    recommendAdmission(origin.at, "night", 2, ctx).candidates.length,
  ).toBeGreaterThan(0);
  expect(
    recommendAdmission(origin.at, "night", 2, { ...ctx, mode: "production" })
      .reason,
  ).toContain("通常モード");
  expect(extensionGate(input)).toContain("土曜日");
  expect(extensionGate(input, "test")).toBeNull();
  expect(
    extensionGate({ ...input, end: "2026-10-30T10:11:00.000Z" }, "test"),
  ).toContain("10分前");
  const decision = recommendExtension(input, ctx);
  expect(decision.blocked).toBe(false);
  expect(decision.candidates).toHaveLength(2);
  await confirmExtension(
    {
      id: "e",
      input,
      ai: decision.recommended,
      final: 30,
      status: decision.status,
      reason: "test",
      createdAt: virtual.toISOString(),
      candidates: decision.candidates,
      forecast: prediction.points,
      included: "unknown",
      observationId: origin.id,
      correctionId: null,
    },
    { ...origin, source: "extension" },
    sandbox,
  );
  expect(await sandbox.extensions.count()).toBe(1);
  expect(await production.extensions.count()).toBe(0);
});
it("同じIDの実測・モデル・学習履歴も別DBに分離する", async () => {
  await Promise.all([initialize(production), initialize(sandbox)]);
  await saveObservation(observed(real), production);
  await saveObservation({ ...observed(), vacant: 3 }, sandbox);
  const before = await exportBackup(production);
  const settings = (await sandbox.settings.get("app"))!,
    current = (await sandbox.models.get(settings.modelId))!;
  const rows: Observation[] = [];
  for (let day = 0; day < 4; day++)
    for (let slot = 0; slot < 23; slot++) {
      const date = new Date(
        new Date("2026-10-09T12:00:00+09:00").getTime() +
          day * 7 * 86400000 +
          slot * 1800000,
      );
      rows.push({
        ...observed(date, `learn-${day}-${slot}`),
        vacant: Math.max(0, 30 - slot),
      });
    }
  await sandbox.observations.bulkAdd(rows);
  const trained = train(
    await sandbox.observations.toArray(),
    [],
    current,
    settings,
    virtual,
  );
  await sandbox.models.add(trained);
  if (trained.accepted)
    await sandbox.settings.update("app", { modelId: trained.id });
  expect(trained.samples).toBe(
    (await sandbox.observations.toArray()).filter(
      (o) => Date.parse(o.at) <= virtual.getTime(),
    ).length,
  );
  expect(await exportBackup(production)).toBe(before);
  expect((await production.observations.get("same"))?.vacant).toBe(10);
  expect((await sandbox.observations.get("same"))?.vacant).toBe(3);
});
it("バックアップの環境を検証しテストデータを本番へ復元できない", async () => {
  await Promise.all([initialize(production), initialize(sandbox)]);
  await saveObservation(observed(real), production);
  await saveObservation(observed(real), sandbox);
  const realPayload = await exportBackup(production),
    testPayload = await exportBackup(sandbox);
  expect(JSON.parse(testPayload).environment).toBe("test");
  await validateBackup(testPayload, "test");
  await expect(restoreBackup(testPayload, production)).rejects.toThrow("相互");
  await expect(restoreBackup(realPayload, sandbox)).rejects.toThrow("相互");
  expect(await production.snapshots.count()).toBe(0);
  const legacy = JSON.parse(realPayload);
  legacy.version = 1;
  delete legacy.environment;
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(legacy.data)),
  );
  legacy.checksum = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  await restoreBackup(JSON.stringify(legacy), production);
  expect(await production.observations.count()).toBe(1);
  await expect(restoreBackup(JSON.stringify(legacy), sandbox)).rejects.toThrow(
    "相互",
  );
});
it("時間外の本番では受付制限を保存せず、仮想時刻では保存可能", async () => {
  const outside = new Store("test-hours-guard", {
    now: () => new Date(virtual),
  });
  await initialize(outside);
  await initialize(sandbox);
  const row = {
    id: "restriction",
    date: "2026-10-30",
    at: virtual.toISOString(),
    plan: "night" as const,
    people: 2,
    ai: 60,
    final: 60,
    manual: false,
    expiresAt: "2026-10-30T14:59:00.000Z",
    updatedAt: virtual.toISOString(),
    reason: "test",
  };
  await expect(saveRestrictions([row], outside)).rejects.toThrow("通常モード");
  await saveRestrictions([row], sandbox);
  expect(await outside.restrictions.count()).toBe(0);
  expect(await sandbox.restrictions.count()).toBe(1);
  outside.close();
  await outside.delete();
});
it("一括削除はテストDBだけを削除し、本番への削除要求は拒否する", async () => {
  await Promise.all([initialize(production), initialize(sandbox)]);
  await saveObservation(observed(real), production);
  await saveObservation(observed(), sandbox);
  const state = storage();
  writeRunSelection(state, "test", virtual);
  expect(() => requestTestReset(state, "production")).toThrow("本番");
  requestTestReset(state, "test");
  const selected = await prepareRunSelection(state);
  expect(selected.mode).toBe("test");
  const fresh = new Store(TEST_DB_NAME, { mode: "test" });
  expect(await fresh.observations.count()).toBe(0);
  expect(await fresh.models.count()).toBe(0);
  expect(await production.observations.count()).toBe(1);
  fresh.close();
});
it("仮想日時をJSTとして保存し通常モードは実日時へ戻せる", () => {
  const state = storage();
  expect(parseVirtualDate("2026-10-30T03:00").toISOString()).toBe(
    "2026-10-29T18:00:00.000Z",
  );
  expect(() => parseVirtualDate("2026-02-30T03:00")).toThrow();
  writeRunSelection(state, "test", virtual);
  expect(readRunSelection(state, real).virtualAt).toBe(virtual.toISOString());
  writeRunSelection(state, "production", real);
  expect(readRunSelection(state, real).mode).toBe("production");
  expect(readRunSelection(state, real).virtualAt).toBe(real.toISOString());
});
it("仮想時刻を戻しても直近5回のスナップショットを保持する", async () => {
  let time = new Date(virtual);
  const testStore = new Store("test-backwards-backup", {
    mode: "test",
    now: () => new Date(time),
  });
  await initialize(testStore);
  const ids: string[] = [];
  for (let i = 0; i < 7; i++) {
    time = new Date(virtual.getTime() - i * 86400000);
    ids.push((await createSnapshot(testStore)).id);
  }
  const saved = await testStore.snapshots.toArray();
  expect(saved).toHaveLength(5);
  expect(saved.some((s) => s.id === ids[6])).toBe(true);
  expect(saved.some((s) => s.id === ids[0] || s.id === ids[1])).toBe(false);
  testStore.close();
  await testStore.delete();
});
