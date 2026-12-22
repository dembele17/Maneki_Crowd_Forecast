import type {
  Candidate,
  ExtensionInput,
  ForecastPoint,
  Plan,
  Rate,
  Settings,
  Observation,
} from "./schema";
import { extensionInputSchema } from "./schema";
import { quote, cheapest, activeRate } from "./pricing";
import { HALF_HOUR, jst } from "./time";
import { aiAvailable, HOURS_MESSAGE, type RunMode } from "./environment";
export interface Context {
  mode?: RunMode;
  now?: string;
  points: ForecastPoint[];
  rates: Rate[];
  settings: Settings;
  origin: Observation;
}
export function pointAt(at: string, context: Context): ForecastPoint | null {
  const time = new Date(at).getTime(),
    origin = new Date(context.origin.at).getTime();
  if (time < origin || time > origin + 12 * HALF_HOUR) return null;
  if (time === origin)
    return {
      at,
      vacant: context.origin.vacant,
      low: Math.max(0, context.origin.vacant - 2),
      high: Math.min(46, context.origin.vacant + 2),
      risk:
        context.origin.vacant === 0
          ? 0.9
          : 1 / (1 + Math.exp((context.origin.vacant - 2) / 3)),
    };
  const sorted = context.points;
  return sorted.find((p) => new Date(p.at).getTime() >= time) ?? null;
}
export function opportunity(
  start: string,
  minutes: number,
  context: Context,
): { known: boolean; loss: number; reason: string } {
  let loss = 0;
  const { settings: s } = context;
  for (let offset = 0; offset < minutes; offset += 30) {
    const at = new Date(
      new Date(start).getTime() + offset * 60000,
    ).toISOString();
    const p = pointAt(at, context);
    if (!p)
      return {
        known: false,
        loss,
        reason: "6時間予測の対象外を含むため機会損失を計算できません",
      };
    const arrival = jst(at);
    // Admission horizon ends at 23:00, but occupancy beyond that remains a material unknown.
    if (arrival.minute >= 1380)
      return {
        known: false,
        loss,
        reason: "23:00以降の占有・需要・料金条件が未登録です",
      };
    const newGuest = cheapest(
      {
        start: at,
        minutes: s.averageStay,
        people: Math.max(1, Math.round(s.averagePeople)),
        drink: "bar",
        membership: true,
        eligible: true,
      },
      context.rates,
      s.drinks,
    );
    if (!newGuest.known)
      return { known: false, loss, reason: "将来の新規受付料金が未確認です" };
    const scarcity =
      p.risk * Math.min(1, s.demandPerSlot / (Math.max(0, p.vacant) + 1));
    loss +=
      (Math.min(1, scarcity) * newGuest.total) /
      Math.max(1, s.averageStay / 30);
  }
  return {
    known: true,
    loss: Math.round(loss),
    reason:
      "来店組数・人数・滞在時間の仮定と予測リスクから算出した推定機会損失",
  };
}
export interface AdmissionResult {
  recommended: number;
  review: boolean;
  candidates: Candidate[];
  point: ForecastPoint | null;
  reason: string;
  assumptions: string[];
}
export function recommendAdmission(
  at: string,
  plan: Plan,
  people: number,
  context: Context,
): AdmissionResult {
  const t = jst(at),
    r = activeRate(context.rates, plan, t.date),
    point = pointAt(at, context);
  const assumptions = [
    `来店${context.settings.demandPerSlot}組/30分・平均${context.settings.averagePeople}人・滞在${context.settings.averageStay}分を仮定。来店数は未観測。`,
    "候補の新規売上は適用可能な会員プランの最安料金。特別プランの資格はそのプラン選択時に限り仮定し、スタッフが実際の資格を確認します。ドリンクバーを仮定。",
    "原則4時間を比較し、候補の部屋占有が長い場合は占有終了まで評価。需要・売上は推定値。",
  ];
  const finish = (
    recommended: number,
    review: boolean,
    reason: string,
    candidates: Candidate[] = [],
  ): AdmissionResult => ({
    recommended,
    review,
    reason,
    candidates,
    point,
    assumptions,
  });
  if (!aiAvailable(context.mode ?? "production", context.now ?? new Date()))
    return finish(0, true, HOURS_MESSAGE);
  if (context.mode !== "test" && !aiAvailable("production", at))
    return finish(0, true, "対象時間は土曜日12:00〜23:00です。");
  if ((plan === "zero" || plan === "mafu") && people < 2)
    return finish(-1, false, "このプランは2人以上が対象です。");
  if (!r || !r.confirmed)
    return finish(
      0,
      true,
      "料金の有効期間・未確認条件を設定で確認してください。",
    );
  if (t.minute < r.start || t.minute > r.end)
    return finish(-1, false, "プランの受付時間外です。");
  if (!point)
    return finish(
      0,
      true,
      "この時間帯の予測がありません。実測を入力してください。",
    );
  if (plan !== "zero" && plan !== "mafu" && people >= 4)
    return finish(
      0,
      false,
      "通常プランの4人以上は原則、AIによる追加制限なし。",
    );
  const expected = r.maxMinutes ?? context.settings.averageStay;
  const maxDuration = Math.max(60, Math.min(360, r.maxMinutes ?? 360));
  const durations = [
    0,
    ...Array.from(
      { length: Math.floor((maxDuration - 60) / 30) + 1 },
      (_, i) => 60 + i * 30,
    ),
  ];
  const candidates: Candidate[] = [
    {
      minutes: -1,
      revenue: 0,
      loss: 0,
      net: 0,
      priceKnown: true,
      reason: "受付不可の場合の増分売上を0円として比較",
    },
  ];
  for (const minutes of durations) {
    const stay = minutes === 0 ? expected : Math.min(minutes, expected);
    const requested = quote(
      {
        start: at,
        minutes: stay,
        people,
        plan,
        drink: plan === "zero" ? "zeroBar" : "bar",
        membership: true,
        eligible: true,
      },
      context.rates,
      context.settings.drinks,
    );
    const price = cheapest(
      {
        eligibleSpecialPlans: plan === "zero" || plan === "mafu" ? [plan] : [],
        start: at,
        minutes: stay,
        people,
        drink: plan === "zero" ? "zeroBar" : "bar",
        membership: true,
        eligible: true,
      },
      context.rates,
      context.settings.drinks,
    );
    const future = opportunity(at, Math.max(240, stay), context);
    // Costs shared across policies cancel; occupied time incurs marginal capacity cost.
    const occupied = opportunity(at, stay, context);
    const known =
      requested.known && price.known && future.known && occupied.known;
    const revenue = requested.known && price.known ? price.total : 0;
    candidates.push({
      minutes,
      revenue,
      loss: occupied.loss,
      net: revenue - occupied.loss,
      priceKnown: known,
      reason: !requested.known
        ? requested.issues.join(" / ")
        : !future.known
          ? future.reason
          : occupied.reason,
    });
  }
  const usable = candidates.filter((c) => c.priceKnown && c.minutes !== -1);
  if (!usable.length)
    return finish(
      0,
      true,
      "比較期間の料金または予測が不足しています。スタッフが条件を確認してください。",
      candidates,
    );
  const best = [candidates[0], ...usable].sort(
    (a, b) => b.net - a.net || a.minutes - b.minutes,
  )[0];
  return finish(
    best.minutes,
    false,
    "候補ごとの新規売上と推定機会損失を比較。最終決定はスタッフが行います。",
    candidates,
  );
}
export interface ExtensionResult {
  status: "allow" | "shorten" | "deny" | "review";
  recommended: number;
  candidates: Candidate[];
  reason: string;
  overdue: boolean;
  blocked: boolean;
}
export function extensionGate(
  input: ExtensionInput,
  mode: RunMode = "production",
): string | null {
  const validated = extensionInputSchema.safeParse(input);
  if (!validated.success) return "入力値を確認してください。";
  if (!aiAvailable(mode, input.now))
    return "延長判断は土曜日12:00〜23:00のみ利用できます。";
  if (input.plan === "mafu" || input.plan === "zero")
    return "まふ・ZEROカラは個別延長判断の対象外です。";
  if (
    new Date(input.start).getTime() >= new Date(input.end).getTime() ||
    new Date(input.start).getTime() > new Date(input.now).getTime()
  )
    return "利用開始時刻と退室予定時刻を確認してください。";
  if (
    new Date(input.end).getTime() - new Date(input.now).getTime() >
    10 * 60000
  )
    return "延長受付は退室10分前から";
  if (
    mode !== "test" &&
    (jst(input.end).date !== jst(input.now).date ||
      jst(input.start).date !== jst(input.now).date)
  )
    return "利用開始・退室予定日は当日の土曜日を指定してください。";
  if (
    Math.abs(
      new Date(input.now).getTime() - new Date(input.observedAt).getTime(),
    ) >
    5 * 60000
  )
    return "空室数の確認から5分以上経過しました。再確認してください。";
  return null;
}
export function recommendExtension(
  input: ExtensionInput,
  context: Context,
): ExtensionResult {
  const gate = extensionGate(input, context.mode);
  const overdue = new Date(input.now).getTime() > new Date(input.end).getTime();
  if (gate)
    return {
      status: "review",
      recommended: -1,
      candidates: [],
      reason: gate,
      overdue,
      blocked: true,
    };
  const candidates: Candidate[] = [
    {
      minutes: 0,
      revenue: 0,
      loss: 0,
      net: 0,
      priceKnown: true,
      reason: "延長なし",
    },
  ];
  // A single request has no artificial people cap; bound computational work by the available 6-hour forecast.
  if (input.minutes > 360)
    return {
      status: "review",
      recommended: -1,
      candidates: [],
      reason:
        "6時間を超える希望は予測範囲外です。スタッフが条件を確認してください。",
      overdue,
      blocked: false,
    };
  for (let minutes = 30; minutes <= input.minutes; minutes += 30) {
    const price = quote(
      {
        start: input.end,
        minutes,
        people: input.people,
        plan: input.plan,
        drink: input.drink,
        membership: input.membership,
        eligible: input.eligible,
      },
      context.rates,
      context.settings.drinks,
      true,
    );
    const loss = opportunity(input.end, minutes, context);
    candidates.push({
      minutes,
      revenue: price.total,
      loss: loss.loss,
      net: price.total - loss.loss,
      priceKnown: price.known && loss.known,
      reason: !price.known ? price.issues.join(" / ") : loss.reason,
    });
  }
  if (candidates.some((c) => !c.priceKnown))
    return {
      status: "review",
      recommended: -1,
      candidates,
      reason:
        "未確認の料金または予測範囲外があります。料金と占有時間を確認してください。",
      overdue,
      blocked: false,
    };
  const best = [...candidates].sort(
    (a, b) => b.net - a.net || a.minutes - b.minutes,
  )[0];
  return {
    status:
      best.minutes === 0
        ? "deny"
        : best.minutes < input.minutes
          ? "shorten"
          : "allow",
    recommended: best.minutes,
    candidates,
    reason:
      "延長追加売上と新規受付の推定機会損失を比較。来店需要は未観測の仮定を含みます。",
    overdue,
    blocked: false,
  };
}
