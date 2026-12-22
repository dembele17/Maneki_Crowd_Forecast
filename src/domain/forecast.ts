import type {
  Observation,
  Pos,
  ForecastPoint,
  Forecast,
  Model,
  Settings,
} from "./schema";
import { HALF_HOUR, jst, iso, uid } from "./time";
import { recordsAtOrBefore, issuedAtOrBefore, modelAvailableAt } from "./as-of";
const clamp = (n: number, min = 0, max = 46) => Math.max(min, Math.min(max, n));
// Staff experience, never represented as observed occupancy or learned demand.
export function priorVacancy(minute: number): number {
  const anchors = [
    [720, 25],
    [900, 2],
    [1020, 14],
    [1140, 11],
    [1260, 2],
    [1380, 12],
    [1500, 23],
    [1740, 32],
  ];
  if (minute <= 720) return 25;
  for (let i = 1; i < anchors.length; i++) {
    const [x, y] = anchors[i];
    const [p, q] = anchors[i - 1];
    if (minute <= x) return q + ((y - q) * (minute - p)) / (x - p);
  }
  return 32;
}
export function baseline(
  origin: Observation,
  horizon: number,
  settings: Settings,
) {
  const minute = jst(origin.at).minute;
  const delta = priorVacancy(minute + horizon * 30) - priorVacancy(minute);
  return clamp(
    origin.vacant * Math.exp(-horizon / 9) +
      priorVacancy(minute + horizon * 30) * (1 - Math.exp(-horizon / 9)) +
      delta * 0.25 +
      origin.departures *
        settings.departureProbability *
        Math.exp(-horizon / 2),
  );
}
export function features(
  origin: Observation,
  horizon: number,
  observations: Observation[],
  pos: Pos[],
  settings: Settings,
): number[] {
  const t = jst(origin.at);
  const before = observations
    .filter((o) => o.at < origin.at && jst(o.at).date === t.date)
    .sort((a, b) => a.at.localeCompare(b.at))
    .at(-1);
  const sales = pos
    .filter((p) => p.at <= origin.at && jst(p.at).date === t.date)
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-2);
  const settled =
    sales.length === 2 && !sales[1].reset && sales[1].total >= sales[0].total
      ? sales[1].total - sales[0].total
      : 0;
  return [
    1,
    origin.vacant / 46,
    origin.departures / 46,
    Math.sin((t.minute / 1440) * 2 * Math.PI),
    Math.cos((t.minute / 1440) * 2 * Math.PI),
    before ? (origin.vacant - before.vacant) / 46 : 0,
    Math.min(settled / 100000, 5),
    horizon / 12,
    baseline(origin, horizon, settings) / 46,
    (horizon / 12) ** 2,
    sales.length === 2 && !sales[1].reset ? 1 : 0,
  ];
}
const dot = (a: number[], b: number[]) =>
  a.reduce((s, x, i) => s + x * b[i], 0);
export function predictPoint(
  origin: Observation,
  horizon: number,
  observations: Observation[],
  pos: Pos[],
  model: Model,
  settings: Settings,
): ForecastPoint {
  const mean =
    model.kind === "ridge" && model.weights.length === 11
      ? clamp(
          dot(
            features(origin, horizon, observations, pos, settings),
            model.weights,
          ) * 46,
        )
      : baseline(origin, horizon, settings);
  const error = Math.max(0.5, model.rmse ?? 7) * Math.sqrt(1 + horizon / 8);
  const low = clamp(mean - 1.64 * error),
    high = clamp(mean + 1.64 * error);
  // Approximate normal left tail for capacity shortage; this is an assumed probability.
  const risk = clamp(1 / (1 + Math.exp((mean - 2) / (error * 0.6))), 0, 1);
  return {
    at: new Date(
      new Date(origin.at).getTime() + horizon * HALF_HOUR,
    ).toISOString(),
    vacant: Math.round(mean * 10) / 10,
    low: Math.floor(low),
    high: Math.ceil(high),
    risk,
  };
}
export function forecast(
  origin: Observation,
  observations: Observation[],
  pos: Pos[],
  model: Model,
  settings: Settings,
  now = new Date(),
): Forecast {
  if (Date.parse(origin.at) > now.getTime())
    throw new Error("現在時刻より未来の実測を予測の基準には使えません");
  if (!modelAvailableAt(model, now))
    throw new Error("現在時刻より未来の学習済みモデルは使用できません");
  observations = recordsAtOrBefore(observations, now);
  pos = recordsAtOrBefore(pos, now);
  return {
    id: uid(),
    createdAt: iso(now),
    observationId: origin.id,
    modelId: model.id,
    points: Array.from({ length: 12 }, (_, i) =>
      predictPoint(origin, i + 1, observations, pos, model, settings),
    ),
    assumptions: [
      "スタッフ経験則は事前知識です。実測データではありません。",
      `退室予定の実現率 ${(settings.departureProbability * 100).toFixed(0)}% を仮定。`,
      "満室リスクと予測幅は近似推定です。保証された確率・信頼区間ではありません。",
      "POS売上は精算時点の観測値。来店需要を直接観測していません。",
    ],
  };
}
export function metrics(actual: number[], predicted: number[]) {
  if (actual.length !== predicted.length || !actual.length)
    return { mae: null, rmse: null, n: 0 };
  const errors = actual.map((a, i) => a - predicted[i]);
  return {
    mae: errors.reduce((s, e) => s + Math.abs(e), 0) / errors.length,
    rmse: Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length),
    n: errors.length,
  };
}
interface Pair {
  origin: Observation;
  horizon: number;
  target: number;
  week: string;
}
function pairs(observations: Observation[]): Pair[] {
  const manual = observations
    .filter((v) => v.source === "manual")
    .sort((a, b) => a.at.localeCompare(b.at));
  const lookup = new Map(manual.map((o) => [new Date(o.at).getTime(), o]));
  const result: Pair[] = [];
  for (const origin of manual)
    for (let h = 1; h <= 12; h++) {
      const target = lookup.get(new Date(origin.at).getTime() + h * HALF_HOUR);
      if (target && jst(target.at).date === jst(origin.at).date)
        result.push({
          origin,
          horizon: h,
          target: target.vacant,
          week: jst(origin.at).date,
        });
    }
  return result;
}
function ridge(x: number[][], y: number[]): number[] {
  const n = x[0].length;
  const a = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) =>
      j === n
        ? x.reduce((s, r, k) => s + r[i] * y[k], 0)
        : x.reduce((s, r) => s + r[i] * r[j], 0) +
          (i === j ? (i === 0 ? 0.01 : 0.25) : 0),
    ),
  );
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let p = i + 1; p < n; p++)
      if (Math.abs(a[p][i]) > Math.abs(a[pivot][i])) pivot = p;
    [a[i], a[pivot]] = [a[pivot], a[i]];
    const v = a[i][i];
    if (Math.abs(v) < 1e-10) throw new Error("学習行列が不安定です");
    for (let j = i; j <= n; j++) a[i][j] /= v;
    for (let k = 0; k < n; k++)
      if (k !== i) {
        const f = a[k][i];
        for (let j = i; j <= n; j++) a[k][j] -= f * a[i][j];
      }
  }
  return a.map((row) => row[n]);
}
export function train(
  observations: Observation[],
  pos: Pos[],
  current: Model,
  settings: Settings,
  now = new Date(),
): Model {
  if (!modelAvailableAt(current, now))
    throw new Error("現在時刻より未来の学習済みモデルは比較に使用できません");
  observations = recordsAtOrBefore(observations, now);
  pos = recordsAtOrBefore(pos, now);
  const all = pairs(observations);
  const weeks = [...new Set(all.map((p) => p.week))].sort();
  const result: Model = {
    id: uid(),
    createdAt: iso(now),
    kind: "ridge",
    weights: [],
    samples: observations.filter((v) => v.source === "manual").length,
    mae: null,
    rmse: null,
    baselineMae: null,
    accepted: false,
    reason: "データ不足：4土曜日・80件以上の実測が必要です。",
    trainedThrough: weeks.at(-1) ?? "",
    validationWeeks: [],
  };
  if (weeks.length < 4 || result.samples < 80) return result;
  const actual: number[] = [],
    predicted: number[] = [],
    base: number[] = [],
    incumbent: number[] = [];
  for (const week of weeks
    .slice(-3)
    .filter(
      (week) => current.kind === "prior" || week > current.trainedThrough,
    )) {
    const training = all.filter((p) => p.week < week);
    const test = all.filter((p) => p.week === week);
    if (training.length < 40 || test.length < 10) continue;
    const weights = ridge(
      training.map((p) =>
        features(p.origin, p.horizon, observations, pos, settings),
      ),
      training.map((p) => p.target / 46),
    );
    for (const p of test) {
      actual.push(p.target);
      predicted.push(
        clamp(
          dot(
            features(p.origin, p.horizon, observations, pos, settings),
            weights,
          ) * 46,
        ),
      );
      base.push(baseline(p.origin, p.horizon, settings));
      incumbent.push(
        predictPoint(p.origin, p.horizon, observations, pos, current, settings)
          .vacant,
      );
    }
    result.validationWeeks.push(week);
  }
  if (!actual.length) {
    result.reason = "評価用の時系列データが不足しています。";
    return result;
  }
  const score = metrics(actual, predicted),
    old = metrics(actual, incumbent),
    baselineScore = metrics(actual, base);
  result.mae = score.mae;
  result.rmse = score.rmse;
  result.baselineMae = baselineScore.mae;
  result.accepted =
    score.mae! <= baselineScore.mae! &&
    score.mae! <= old.mae! &&
    score.rmse! <= old.rmse!;
  result.reason = result.accepted
    ? "時系列分割でベースライン・現行モデルを比較し、MAE・RMSEの悪化なし。"
    : "時系列評価で改善が確認できないため現行モデルを維持。";
  result.weights = ridge(
    all.map((p) => features(p.origin, p.horizon, observations, pos, settings)),
    all.map((p) => p.target / 46),
  );
  return result;
}
export function observedAccuracy(
  forecasts: Forecast[],
  observations: Observation[],
  now = new Date(),
) {
  forecasts = issuedAtOrBefore(forecasts, now);
  observations = recordsAtOrBefore(observations, now);
  const rows: {
    week: string;
    at: string;
    actual: number;
    predicted: number;
  }[] = [];
  for (const o of observations.filter((o) => o.source === "manual")) {
    // Evaluate only genuine, prior-issued 30-minute-ahead forecasts, never backfills.
    const eligible = forecasts
      .filter(
        (f) =>
          new Date(f.createdAt).getTime() <= new Date(o.at).getTime() &&
          f.points[0] &&
          new Date(f.points[0].at).getTime() === new Date(o.at).getTime(),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (eligible[0])
      rows.push({
        week: jst(o.at).date,
        at: o.at,
        actual: o.vacant,
        predicted: eligible[0].points[0].vacant,
      });
  }
  return {
    rows,
    ...metrics(
      rows.map((r) => r.actual),
      rows.map((r) => r.predicted),
    ),
  };
}
