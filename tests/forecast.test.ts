import { it, expect } from "vitest";
import {
  forecast,
  metrics,
  train,
  features,
  observedAccuracy,
} from "../src/domain/forecast";
import { defaultSettings } from "../src/data/db";
import { at } from "../src/domain/time";
import type { Model, Observation } from "../src/domain/schema";
const model: Model = {
  id: "prior",
  kind: "prior",
  weights: [],
  samples: 0,
  mae: null,
  rmse: null,
  baselineMae: null,
  accepted: true,
  createdAt: new Date().toISOString(),
  trainedThrough: "",
  reason: "prior",
  validationWeeks: [],
};
const origin: Observation = {
  id: "a",
  at: at("2026-10-31", "12:00").toISOString(),
  vacant: 20,
  departures: 5,
  source: "manual",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};
it("最大6時間・0〜46室と予測幅", () => {
  const f = forecast(
    origin,
    [origin],
    [],
    model,
    defaultSettings,
    new Date(origin.at),
  );
  expect(f.points).toHaveLength(12);
  expect(
    new Date(f.points[11].at).getTime() - new Date(origin.at).getTime(),
  ).toBe(6 * 3600000);
  expect(
    f.points.every(
      (p) =>
        p.low >= 0 && p.high <= 46 && p.low <= p.vacant && p.high >= p.vacant,
    ),
  ).toBe(true);
});
it("MAEとRMSE・欠測評価", () => {
  expect(metrics([2, 6], [4, 2])).toEqual({
    mae: 3,
    rmse: Math.sqrt(10),
    n: 2,
  });
  expect(metrics([], []).mae).toBeNull();
  expect(
    observedAccuracy(
      [
        forecast(
          origin,
          [origin],
          [],
          model,
          defaultSettings,
          new Date(origin.at),
        ),
      ],
      [origin],
    ).n,
  ).toBe(0);
});
it("将来の観測やPOSを特徴量に混ぜない", () => {
  expect(features(origin, 2, [origin], [], defaultSettings)).toEqual(
    features(
      origin,
      2,
      [
        origin,
        { ...origin, at: at("2026-10-31", "13:00").toISOString(), vacant: 0 },
      ],
      [],
      defaultSettings,
    ),
  );
});
it("不足時は学習を見送り", () => {
  expect(
    train([origin], [], model, defaultSettings, new Date(origin.at)).accepted,
  ).toBe(false);
});
it("4週の実測を時系列分割・不採用でも現行モデルを変更しない", () => {
  const obs: Observation[] = [];
  for (let w = 0; w < 4; w++)
    for (let i = 0; i < 23; i++) {
      const d = new Date(
        at("2026-10-10", "12:00").getTime() + w * 7 * 86400000 + i * 1800000,
      );
      obs.push({
        ...origin,
        id: `${w}-${i}`,
        at: d.toISOString(),
        vacant: Math.max(0, 30 - i),
        departures: 1,
      });
    }
  const trained = train(
    obs,
    [],
    model,
    defaultSettings,
    at("2026-11-01", "00:00"),
  );
  expect(trained.samples).toBe(92);
  expect(trained.validationWeeks.length).toBe(3);
  expect(trained.weights).toHaveLength(11);
  expect(trained.mae).not.toBeNull();
  expect(model.id).toBe("prior");
});
