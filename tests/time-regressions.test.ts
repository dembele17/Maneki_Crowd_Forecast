import { it, expect, afterEach, vi } from "vitest";
import {
  recordsAtOrBefore,
  issuedAtOrBefore,
  latestRecordAtOrBefore,
  modelAtOrBefore,
} from "../src/domain/as-of";
import { occupiedRooms, occupiedRoomsHint } from "../src/domain/rooms";
import {
  features,
  forecast,
  train,
  observedAccuracy,
} from "../src/domain/forecast";
import { defaultSettings, posIncrements } from "../src/data/db";
import { readRunSelection, writeRunSelection } from "../src/data/run-session";
import { createRuntime } from "../src/runtime";
import { at } from "../src/domain/time";
import type { Model, Observation, Pos, Forecast } from "../src/domain/schema";
const now = at("2026-10-31", "18:35");
const obs = (time: string, vacant = 10): Observation => ({
  id: time,
  at: at("2026-10-31", time).toISOString(),
  vacant,
  departures: 1,
  source: "manual",
  createdAt: at("2026-10-31", time).toISOString(),
  updatedAt: at("2026-10-31", time).toISOString(),
});
const pos = (time: string, total: number, reset = false): Pos => ({
  id: time,
  at: at("2026-10-31", time).toISOString(),
  total,
  reset,
  createdAt: at("2026-10-31", time).toISOString(),
  updatedAt: at("2026-10-31", time).toISOString(),
});
const prior: Model = {
  id: "prior",
  kind: "prior",
  weights: [],
  samples: 0,
  mae: null,
  rmse: null,
  baselineMae: null,
  accepted: true,
  createdAt: at("2026-10-31", "18:00").toISOString(),
  trainedThrough: "",
  reason: "prior",
  validationWeeks: [],
};
const learned = (id: string, time: string): Model => ({
  ...prior,
  id,
  kind: "ridge",
  weights: [0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  createdAt: at("2026-10-31", time).toISOString(),
  trainedThrough: "2026-10-31",
  samples: 100,
  mae: 1,
  rmse: 1,
});
const storage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  } satisfies Storage;
};
afterEach(() => vi.useRealTimers());
it("未来のPOSを除きリセット済みの18:30・90000円を選び、差分を捏造しない", () => {
  const rows = [
    pos("18:00", 100000),
    pos("18:30", 90000, true),
    pos("23:30", 120000),
  ];
  expect(
    latestRecordAtOrBefore([...rows].reverse(), now, "2026-10-31"),
  ).toEqual(rows[1]);
  const selected = recordsAtOrBefore(rows, now);
  expect(selected).toHaveLength(2);
  expect(posIncrements(selected).map((p) => p.amount)).toEqual([null, null]);
  expect(rows).toHaveLength(3);
});
it("過去記録なしは未入力、時刻の一致は対象、別営業日のPOSを代用しない", () => {
  const rows = [pos("18:00", 100000)];
  expect(
    latestRecordAtOrBefore(rows, at("2026-10-31", "17:59"), "2026-10-31"),
  ).toBeUndefined();
  expect(
    latestRecordAtOrBefore(rows, at("2026-10-31", "18:00"), "2026-10-31"),
  ).toEqual(rows[0]);
  expect(latestRecordAtOrBefore(rows, now, "2026-10-30")).toBeUndefined();
});
it("未来の実測を表示候補にせず予測特徴量にも未来のPOSを混ぜない", () => {
  const past = obs("18:30", 8),
    future = obs("23:30", 0),
    sales = [pos("18:00", 100000), pos("18:30", 90000, true)];
  expect(recordsAtOrBefore([past, future], now)).toEqual([past]);
  expect(
    features(
      past,
      1,
      [past, future],
      [...sales, pos("23:30", 120000)],
      defaultSettings,
    ),
  ).toEqual(features(past, 1, [past], sales, defaultSettings));
  const prediction = forecast(
    past,
    [past, future],
    [...sales, pos("23:30", 120000)],
    prior,
    defaultSettings,
    now,
  );
  expect(prediction.points).toEqual(
    forecast(past, [past], sales, prior, defaultSettings, now).points,
  );
  expect(() =>
    forecast(future, [future], [], prior, defaultSettings, now),
  ).toThrow("未来の実測");
});
it("未来に学習したモデルは使わず利用可能な旧モデルを選び設定自体は変更しない", () => {
  const old = learned("old", "18:00"),
    future = learned("future", "23:30");
  expect(modelAtOrBefore([prior, old, future], "future", now)).toBe(old);
  expect(modelAtOrBefore([prior, future], "future", now)).toBe(prior);
  expect(
    modelAtOrBefore([prior, old, future], "future", at("2026-10-31", "23:35")),
  ).toBe(future);
  expect(() =>
    forecast(obs("18:30"), [], [], future, defaultSettings, now),
  ).toThrow("未来の学習済みモデル");
});
it("初期モデル作成より前の時計でも未学習ルールに戻り、未来のモデル履歴は表示対象外", () => {
  const laterPrior = {
      ...prior,
      createdAt: at("2026-10-31", "23:30").toISOString(),
    },
    future = learned("future", "23:30");
  expect(modelAtOrBefore([laterPrior, future], "future", now)).toBe(laterPrior);
  expect(issuedAtOrBefore([laterPrior, future], now)).toEqual([]);
});
it("分析の精度評価は未来の実測と未来発行の予測を除外", () => {
  const history: Forecast = {
    id: "past",
    createdAt: at("2026-10-31", "18:00").toISOString(),
    observationId: "18:00",
    modelId: "prior",
    assumptions: [],
    points: [{ at: obs("18:30").at, vacant: 8, low: 0, high: 46, risk: 0.1 }],
  };
  const future: Forecast = {
    ...history,
    id: "future",
    createdAt: at("2026-10-31", "23:00").toISOString(),
    points: [{ ...history.points[0], at: obs("23:30").at, vacant: 40 }],
  };
  const actual = [obs("18:30", 8), obs("23:30", 0)];
  const result = observedAccuracy([history, future], actual, now);
  expect(result.n).toBe(1);
  expect(result.mae).toBe(0);
  expect(result.rows[0].at).toBe(actual[0].at);
  expect(observedAccuracy([future], actual, now).n).toBe(0);
});
it("学習は参照時刻より未来の教師データ・POSを除外する", () => {
  const observations: Observation[] = [];
  for (let week = 0; week < 4; week++)
    for (let slot = 0; slot < 23; slot++) {
      const date = new Date(
        at("2026-10-10", "12:00").getTime() +
          week * 7 * 86400000 +
          slot * 1800000,
      );
      observations.push({
        ...obs("18:00"),
        id: `${week}-${slot}`,
        at: date.toISOString(),
        vacant: Math.max(0, 30 - slot),
      });
    }
  const visible = recordsAtOrBefore(observations, now);
  const a = train(
      observations,
      [pos("23:30", 120000)],
      prior,
      defaultSettings,
      now,
    ),
    b = train(visible, [], prior, defaultSettings, now);
  expect(a.samples).toBe(visible.length);
  expect(a.samples).toBeLessThan(observations.length);
  expect(a.weights).toEqual(b.weights);
  expect(a.mae).toBe(b.mae);
});
it("空室が範囲内の整数だけ使用中室数と退室予定上限に変換する", () => {
  for (const value of ["", " ", 47, -1, 1.5, "1.5", "invalid", NaN, Infinity]) {
    expect(occupiedRooms(value)).toBeNull();
    expect(occupiedRoomsHint(occupiedRooms(value))).toContain("未確定");
  }
  expect(occupiedRooms(0)).toBe(46);
  expect(occupiedRooms("46")).toBe(0);
  expect(occupiedRooms("10")).toBe(36);
  expect(occupiedRoomsHint(36)).toBe("使用中 36室以下");
});
it("仮想時計は18:32まで進めて再読み込みしても基準点を保持し継続する", () => {
  vi.useFakeTimers();
  const state = storage();
  vi.setSystemTime(at("2026-10-31", "13:00"));
  writeRunSelection(state, "test", at("2026-10-31", "18:30"));
  const first = createRuntime(readRunSelection(state));
  vi.setSystemTime(at("2026-10-31", "13:02"));
  expect(first.now()).toEqual(at("2026-10-31", "18:32"));
  const second = createRuntime(readRunSelection(state));
  expect(second.now()).toEqual(first.now());
  vi.setSystemTime(at("2026-10-31", "13:03"));
  expect(second.now()).toEqual(at("2026-10-31", "18:33"));
  first.store.close();
  second.store.close();
});
it("日時の再適用だけは新しい指定日時に切り替わり通常モードは実時計を使う", () => {
  vi.useFakeTimers();
  const state = storage();
  vi.setSystemTime(at("2026-10-31", "13:02"));
  writeRunSelection(state, "test", at("2026-10-31", "18:30"));
  const runtime = createRuntime(readRunSelection(state));
  expect(runtime.now()).toEqual(at("2026-10-31", "18:30"));
  writeRunSelection(state, "production", runtime.now());
  expect(createRuntime(readRunSelection(state)).now()).toEqual(
    at("2026-10-31", "13:02"),
  );
  runtime.store.close();
});
it("旧形式セッションは一度だけ基準点を補い、その後の再読み込みでは戻らない", () => {
  vi.useFakeTimers();
  const state = storage();
  state.setItem(
    "maneki-run-session-v1",
    JSON.stringify({
      mode: "test",
      virtualAt: at("2026-10-31", "18:30").toISOString(),
    }),
  );
  vi.setSystemTime(at("2026-10-31", "13:00"));
  const migrated = readRunSelection(state);
  expect(migrated.realStartedAt).toBe(Date.now());
  vi.setSystemTime(at("2026-10-31", "13:02"));
  expect(readRunSelection(state).realStartedAt).toBe(migrated.realStartedAt);
  const runtime = createRuntime(readRunSelection(state));
  expect(runtime.now()).toEqual(at("2026-10-31", "18:32"));
  runtime.store.close();
});
