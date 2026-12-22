import { it, expect, afterEach } from "vitest";
import {
  recommendAdmission,
  recommendExtension,
  extensionGate,
  type Context,
} from "../src/domain/optimization";
import { initialRates } from "../src/domain/pricing";
import { defaultSettings, Store } from "../src/data/db";
import {
  saveRestrictions,
  overrideRestriction,
  confirmExtension,
} from "../src/data/decisions";
import type {
  ExtensionInput,
  Extension,
  Observation,
  Restriction,
} from "../src/domain/schema";
const now = "2026-10-31T10:00:00.000Z"; // 19:00 JST
const origin: Observation = {
  id: "o",
  at: now,
  vacant: 0,
  departures: 1,
  source: "extension",
  createdAt: now,
  updatedAt: now,
};
const context: Context = {
  now,
  origin,
  settings: { ...defaultSettings, averagePeople: 10, demandPerSlot: 10 },
  rates: initialRates(),
  points: Array.from({ length: 12 }, (_, i) => ({
    at: new Date(new Date(now).getTime() + (i + 1) * 1800000).toISOString(),
    vacant: i === 0 ? 46 : 0,
    low: 0,
    high: 46,
    risk: i === 0 ? 0 : 1,
  })),
};
const input: ExtensionInput = {
  now,
  end: "2026-10-31T10:10:00.000Z",
  start: "2026-10-31T08:00:00.000Z",
  people: 1,
  plan: "night",
  drink: "bar",
  minutes: 60,
  vacant: 0,
  membership: true,
  eligible: true,
  observedAt: now,
};
const store = new Store("test-decisions", { now: () => new Date(now) });
afterEach(async () => {
  await Promise.all(store.tables.map((t) => t.clear()));
});
it("10分前は可能・11分前は判定を作らない・超過は明示", () => {
  expect(extensionGate(input)).toBeNull();
  expect(
    recommendExtension({ ...input, end: "2026-10-31T10:11:00.000Z" }, context)
      .candidates,
  ).toHaveLength(0);
  expect(
    recommendExtension({ ...input, end: "2026-10-31T09:59:00.000Z" }, context)
      .overdue,
  ).toBe(true);
});
it("まふ・ZEROカラ対象外・対象曜日を検証", () => {
  expect(extensionGate({ ...input, plan: "zero" })).toContain("対象外");
  expect(extensionGate({ ...input, plan: "mafu" })).toContain("対象外");
  expect(
    extensionGate({ ...input, now: "2026-10-30T10:00:00.000Z" }),
  ).toContain("土曜日");
});
it("60分より30分の期待増分が高ければ短縮案を提示", () => {
  const r = recommendExtension(input, context);
  expect(r.status).toBe("shorten");
  expect(r.recommended).toBe(30);
});
it("通常4人以上の原則・特別1人は対象外・通常は候補を生成", () => {
  expect(recommendAdmission(now, "night", 4, context).recommended).toBe(0);
  expect(recommendAdmission(now, "zero", 1, context).recommended).toBe(-1);
  expect(
    recommendAdmission(now, "night", 1, context).candidates.length,
  ).toBeGreaterThan(1);
});
it("再予測しても有効な手動変更を保持", async () => {
  const row: Restriction = {
    id: "r",
    date: "2026-10-31",
    at: now,
    plan: "night",
    people: 1,
    ai: 60,
    final: 60,
    manual: false,
    expiresAt: "2099-01-01T00:00:00.000Z",
    updatedAt: now,
    reason: "",
  };
  await saveRestrictions([row], store);
  await overrideRestriction(row, 90, "現場判断", store);
  await saveRestrictions([{ ...row, ai: 120 }], store);
  const saved = await store.restrictions.get("r");
  expect(saved?.ai).toBe(120);
  expect(saved?.final).toBe(90);
});
it("延長確定時のみ補正し二重補正を防止", async () => {
  const result = recommendExtension(input, context);
  const record: Extension = {
    id: "e",
    input,
    ai: result.recommended,
    final: 30,
    status: result.status,
    reason: "",
    createdAt: now,
    candidates: result.candidates,
    forecast: context.points,
    included: "yes",
    observationId: "o",
    correctionId: null,
  };
  await confirmExtension(record, origin, store, new Date(now));
  expect((await store.observations.get("o"))?.departures).toBe(0);
  await expect(
    confirmExtension(record, origin, store, new Date(now)),
  ).rejects.toThrow("すでに");
  expect(await store.adjustments.count()).toBe(1);
});
it("不明なら減算しない・負数ならトランザクションを戻す", async () => {
  const result = recommendExtension(input, context);
  const record: Extension = {
    id: "e",
    input,
    ai: result.recommended,
    final: 30,
    status: result.status,
    reason: "",
    createdAt: now,
    candidates: result.candidates,
    forecast: [],
    included: "unknown",
    observationId: "o",
    correctionId: null,
  };
  await confirmExtension(record, origin, store, new Date(now));
  expect(await store.adjustments.count()).toBe(0);
  await expect(
    confirmExtension(
      { ...record, id: "f", included: "yes" },
      { ...origin, id: "q", departures: 0 },
      store,
      new Date(now),
    ),
  ).rejects.toThrow("0室");
  expect(await store.observations.get("q")).toBeUndefined();
});
