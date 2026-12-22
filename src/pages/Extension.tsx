import { useRuntime } from "../runtime";
import { localDateTime, parseVirtualDate } from "../data/run-session";
import { useState, type FormEvent } from "react";
import { Clock3, CheckCircle2 } from "lucide-react";
import {
  Card,
  PageTitle,
  Notice,
  Field,
  ErrorText,
  Candidates,
  Empty,
  message,
} from "../components/ui";
import type { AppData } from "../data/useStore";
import type {
  Plan,
  Drink,
  ExtensionInput,
  Observation,
  Forecast,
} from "../domain/schema";
import { drinkNames, planNames } from "../domain/pricing";
import {
  recommendExtension,
  extensionGate,
  type ExtensionResult,
  type Context,
} from "../domain/optimization";
import { at, hm, iso, jst, stamp, uid, inHours } from "../domain/time";
import { saveObservation } from "../data/db";
import { confirmExtension } from "../data/decisions";
import { compute } from "../data/worker";
import { occupiedRooms, occupiedRoomsHint } from "../domain/rooms";
import {
  recordsAtOrBefore,
  latestRecordAtOrBefore,
  modelAtOrBefore,
} from "../domain/as-of";
type Evaluation = {
  id: string;
  input: ExtensionInput;
  observation: Observation;
  result: ExtensionResult;
  forecast: Forecast;
};
export default function Extension({
  data,
  toast,
}: {
  data: AppData;
  toast: (s: string) => void;
}) {
  const runtime = useRuntime();
  const { store, mode } = runtime;
  const test = mode === "test";
  const current = jst(runtime.now());
  const latest = latestRecordAtOrBefore(
    data.observations,
    runtime.now(),
    current.date,
  );
  const [end, setEnd] = useState(
      test
        ? localDateTime(new Date(runtime.now().getTime() + 10 * 60000))
        : hm(Math.min(1439, current.minute + 10)),
    ),
    [start, setStart] = useState(
      test
        ? localDateTime(new Date(runtime.now().getTime() - 60 * 60000))
        : hm(Math.max(720, current.minute - 60)),
    ),
    [people, setPeople] = useState("2"),
    [plan, setPlan] = useState<Plan>("night"),
    [drink, setDrink] = useState<Drink>("bar"),
    [minutes, setMinutes] = useState("60");
  const [vacant, setVacant] = useState(String(latest?.vacant ?? "")),
    [departures, setDepartures] = useState(String(latest?.departures ?? "")),
    [membership, setMembership] = useState(false),
    [eligible, setEligible] = useState(false),
    [included, setIncluded] = useState<"yes" | "no" | "unknown">("unknown");
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null),
    [final, setFinal] = useState("0"),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false);
  const labels = {
    allow: "延長許可を推奨",
    shorten: "短時間の延長を提案",
    deny: "延長不可を推奨",
    review: "判断困難・要確認",
  };
  const occupied = occupiedRooms(vacant);
  async function evaluate(e: FormEvent) {
    e.preventDefault();
    setError("");
    setEvaluation(null);
    setSaved(false);
    setBusy(true);
    try {
      const now = iso(runtime.now());
      const date = jst(now).date;
      const input: ExtensionInput = {
        now,
        end: (test ? parseVirtualDate(end) : at(date, end)).toISOString(),
        start: (test ? parseVirtualDate(start) : at(date, start)).toISOString(),
        people: Number(people),
        plan,
        drink,
        minutes: Number(minutes),
        vacant: Number(vacant),
        membership,
        eligible,
        observedAt: now,
      };
      const gate = extensionGate(input, mode);
      if (gate) throw new Error(gate);
      const observation: Observation = {
        id: uid(),
        at: now,
        vacant: input.vacant,
        departures: Number(departures),
        source: "extension",
        createdAt: now,
        updatedAt: now,
      };
      await saveObservation(observation, store);
      const asOf = new Date(now);
      const model = modelAtOrBefore(data.models, data.settings.modelId, asOf);
      if (!model) throw new Error("有効なモデルがありません");
      const forecast = await compute<Forecast>({
        type: "forecast",
        now,
        mode,
        origin: observation,
        observations: [
          ...recordsAtOrBefore(data.observations, asOf),
          observation,
        ],
        pos: recordsAtOrBefore(data.pos, asOf),
        model,
        settings: data.settings,
      });
      const context: Context = {
        now,
        mode,
        origin: observation,
        points: forecast.points,
        rates: data.rates,
        settings: data.settings,
      };
      const result = recommendExtension(input, context);
      setEvaluation({ id: uid(), input, observation, result, forecast });
      setFinal(String(result.recommended >= 0 ? result.recommended : 0));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (!evaluation) return;
    setBusy(true);
    setError("");
    try {
      await confirmExtension(
        {
          id: evaluation.id,
          input: evaluation.input,
          ai: evaluation.result.recommended,
          final: Number(final),
          status: evaluation.result.status,
          reason,
          createdAt: iso(runtime.now()),
          candidates: evaluation.result.candidates,
          forecast: evaluation.forecast.points,
          included,
          observationId: evaluation.observation.id,
          correctionId: null,
        },
        evaluation.observation,
        store,
        runtime.now(),
      );
      setSaved(true);
      toast(
        "最終判断を保存しました。退室予定の補正対象の場合は予測を更新します。",
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function invalidate() {
    setEvaluation(null);
    setSaved(false);
    setError("");
  }
  return (
    <>
      <PageTitle
        eyebrow="EXTENSION ADVISOR"
        title="AI延長判断"
        description="延長希望があったとき、追加売上と推定機会損失を比較します。"
        action={
          <span className="badge">
            <Clock3 size={14} /> 退室10分前から
          </span>
        }
      />
      {!test && !inHours(runtime.now()) ? (
        <Notice>
          現在は対象時間外です。個別判定は土曜日12:00〜23:00に利用できます。現在日時：
          {stamp(runtime.now())} JST
        </Notice>
      ) : null}
      <Notice>
        まふ・ZEROカラは対象外です。これらの自動延長・退出電話はスタッフが現場で対応します。
      </Notice>
      <div className="two-columns extension-grid">
        <Card title="延長希望客の情報" eyebrow="GUEST DETAILS">
          <form onSubmit={evaluate} onChange={invalidate}>
            <div className="form-grid">
              <Field label="現在の退室予定時刻">
                <input
                  required
                  type={test ? "datetime-local" : "time"}
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </Field>
              <Field label="利用開始時刻">
                <input
                  required
                  type={test ? "datetime-local" : "time"}
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </Field>
              <Field label="利用人数">
                <input
                  required
                  type="number"
                  min="1"
                  inputMode="numeric"
                  value={people}
                  onChange={(e) => setPeople(e.target.value)}
                />
              </Field>
              <Field label="現在のプラン">
                <select
                  value={plan}
                  onChange={(e) => setPlan(e.target.value as Plan)}
                >
                  {Object.entries(planNames)
                    .filter(([id]) => !["zero", "mafu", "morning"].includes(id))
                    .map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="ドリンクオプション">
                <select
                  value={drink}
                  onChange={(e) => setDrink(e.target.value as Drink)}
                >
                  {Object.entries(drinkNames)
                    .filter(([id]) => id !== "zeroBar")
                    .map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="希望延長時間（分）" hint="30分単位">
                <input
                  required
                  type="number"
                  min="30"
                  step="30"
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value)}
                />
              </Field>
              <Field
                label="現在の空室数（室）"
                hint={
                  latest
                    ? `直近実測 ${stamp(latest.at)}。現場で確認してください。`
                    : "直近の実測がありません"
                }
              >
                <input
                  required
                  type="number"
                  min="0"
                  max="46"
                  value={vacant}
                  onChange={(e) => setVacant(e.target.value)}
                />
              </Field>
              <Field
                label="今後30分以内の退室予定（室）"
                hint={occupiedRoomsHint(occupied)}
              >
                <input
                  required
                  type="number"
                  min="0"
                  max={occupied ?? undefined}
                  value={departures}
                  onChange={(e) => setDepartures(e.target.value)}
                />
              </Field>
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={membership}
                onChange={(e) => setMembership(e.target.checked)}
              />
              会員料金の対象を確認した
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={eligible}
                onChange={(e) => setEligible(e.target.checked)}
              />
              選択プランの適用資格・条件を確認した
            </label>
            <div className="form-actions">
              <button className="primary" disabled={busy}>
                空室を確認して判定
              </button>
            </div>
            <p className="muted small">
              確認した空室数と退室予定を、現在の実測時刻付きで保存します。
            </p>
          </form>
        </Card>
        <Card title="判断結果" eyebrow="RECOMMENDATION">
          {!evaluation ? (
            <Empty title="情報を入力して個別に判定">
              退室11分以上前の仮判定は行いません。
            </Empty>
          ) : (
            <>
              <div className="decision-summary">
                <span>AIの推奨</span>
                <strong>{labels[evaluation.result.status]}</strong>
                {evaluation.result.recommended > 0 ? (
                  <b>{evaluation.result.recommended}分の延長</b>
                ) : null}
                <p>{evaluation.result.reason}</p>
              </div>
              {evaluation.result.overdue ? (
                <Notice>
                  退室予定時刻を過ぎています。超過を確認して最終判断してください。
                </Notice>
              ) : null}
              <Candidates items={evaluation.result.candidates} extension />
              <p className="muted small">
                需要は来店{data.settings.demandPerSlot}組/30分、平均
                {data.settings.averagePeople}人、滞在{data.settings.averageStay}
                分を仮定。機会損失は実測値ではありません。
              </p>
              <details>
                <summary>予測空室・不確実性</summary>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>時刻</th>
                        <th>予測空室</th>
                        <th>幅（近似）</th>
                        <th>満室リスク</th>
                      </tr>
                    </thead>
                    <tbody>
                      {evaluation.forecast.points.map((p) => (
                        <tr key={p.at}>
                          <td>{stamp(p.at)}</td>
                          <td>{p.vacant}室</td>
                          <td>
                            {p.low}〜{p.high}室
                          </td>
                          <td>約{Math.round(p.risk * 100)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              <hr />
              {saved ? (
                <Notice tone="green">
                  <CheckCircle2 size={18} />
                  スタッフの最終判断を保存しました。
                </Notice>
              ) : (
                <>
                  <Field label="スタッフの最終判断">
                    <select
                      value={final}
                      onChange={(e) => setFinal(e.target.value)}
                    >
                      <option value="0">延長不可</option>
                      {Number(minutes) <= 360
                        ? Array.from(
                            { length: Math.floor(Number(minutes) / 30) },
                            (_, i) => (i + 1) * 30,
                          ).map((n) => (
                            <option key={n} value={n}>
                              {n}分の延長を許可
                            </option>
                          ))
                        : null}
                    </select>
                  </Field>
                  <Field label="この客は確認した退室予定集計に含まれますか？">
                    <select
                      value={included}
                      onChange={(e) =>
                        setIncluded(e.target.value as typeof included)
                      }
                    >
                      <option value="unknown">不明（自動で減算しない）</option>
                      <option value="yes">含まれる</option>
                      <option value="no">含まれない</option>
                    </select>
                  </Field>
                  <Field label="変更理由（任意）">
                    <input
                      value={reason}
                      list="extension-reasons"
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="選択または自由入力"
                    />
                    <datalist id="extension-reasons">
                      <option>現場の混雑状況を優先</option>
                      <option>予約を考慮</option>
                      <option>お客様の希望に対応</option>
                      <option>料金を別途確認済み</option>
                    </datalist>
                  </Field>
                  <p className="muted small">
                    延長後に「今後30分以内」から外れる場合のみ1室を補正します。不明の場合は減算しません。確認値はデータ入力画面で修正できます。
                  </p>
                  <button
                    className="primary full"
                    disabled={busy || evaluation.result.blocked}
                    onClick={confirm}
                  >
                    スタッフの最終判断を確定
                  </button>
                </>
              )}
            </>
          )}
          <ErrorText error={error} />
        </Card>
      </div>
      <Card title="延長判断履歴">
        {!data.extensions.length ? (
          <Empty title="確定した判断はまだありません" />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>判断日時（JST）</th>
                  <th>人数</th>
                  <th>AI推奨</th>
                  <th>スタッフ最終判断</th>
                  <th>理由</th>
                  <th>退室予定補正</th>
                </tr>
              </thead>
              <tbody>
                {[...data.extensions].reverse().map((e) => (
                  <tr key={e.id}>
                    <th>{stamp(e.createdAt)}</th>
                    <td>{e.input.people}人</td>
                    <td>{e.ai < 0 ? "要確認" : `${e.ai}分`}</td>
                    <td>{e.final === 0 ? "延長不可" : `${e.final}分`}</td>
                    <td>{e.reason || "—"}</td>
                    <td>{e.correctionId ? "補正済み" : "なし"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          全来客の記録ではないため、判断履歴を学習の正解ラベルには使用しません。
        </p>
      </Card>
    </>
  );
}
