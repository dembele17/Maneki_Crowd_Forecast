import { useRuntime } from "../runtime";
import { useEffect, useMemo, useState } from "react";
import { SlidersHorizontal, RefreshCw, Hand, ChevronRight } from "lucide-react";
import {
  Card,
  PageTitle,
  Notice,
  Field,
  Modal,
  Candidates,
  ErrorText,
  limitText,
  message,
} from "../components/ui";
import {
  recommendAdmission,
  type Context,
  type AdmissionResult,
} from "../domain/optimization";
import { planNames } from "../domain/pricing";
import type { Plan, Restriction } from "../domain/schema";
import type { AppData } from "../data/useStore";
import {
  saveRestrictions,
  overrideRestriction,
  releaseRestriction,
  restrictionId,
} from "../data/decisions";
import { at, hm, jst } from "../domain/time";
type Cell = { row: Restriction; result: AdmissionResult };

function admissionCell(
  time: string,
  plan: Plan,
  people: number,
  context: Context,
): Cell {
  const date = jst(time).date;
  const result = recommendAdmission(time, plan, people, context);
  return {
    result,
    row: {
      id: restrictionId(time, plan, people),
      date,
      at: time,
      plan,
      people,
      ai: result.recommended,
      final: result.recommended,
      manual: false,
      expiresAt: at(date, "23:59").toISOString(),
      updatedAt: context.origin.updatedAt,
      reason: result.reason,
    },
  };
}

// Use the current calculation unless an unexpired staff setting takes priority.
function activeManual(
  saved: Restriction | undefined,
  now: Date,
): saved is Restriction {
  return !!saved?.manual && new Date(saved.expiresAt) > now;
}
function displayedCell(cell: Cell, saved: Restriction | undefined, now: Date) {
  const row = activeManual(saved, now) ? saved : cell.row;
  const review = !row.manual && cell.result.review;
  return {
    row,
    text: review ? "要確認" : limitText(row.final),
    tone: row.manual
      ? "manual"
      : review
        ? "review"
        : row.final === -1
          ? "unavailable"
          : row.final > 0
            ? "limited"
            : "free",
  };
}
export default function Admission({
  data,
  date,
  context,
  toast,
}: {
  data: AppData;
  date: string;
  context: Context | null;
  toast: (s: string) => void;
}) {
  const { store, mode, now: runtimeNow } = useRuntime();
  const now = runtimeNow();
  const slotCount = mode === "test" ? 48 : 23,
    firstMinute = mode === "test" ? 0 : 720;
  const [plan, setPlan] = useState<Plan>("day"),
    [lookupPlan, setLookupPlan] = useState<Plan>("day"),
    [lookupPeople, setLookupPeople] = useState("2"),
    [extra, setExtra] = useState(""),
    [selected, setSelected] = useState<Cell | null>(null),
    [final, setFinal] = useState(0),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const people = [1, 2, 3, 4];
  if (Number.isSafeInteger(Number(extra)) && Number(extra) > 4)
    people.push(Number(extra));
  const columns = people.join(",");
  const contextKey = JSON.stringify(context);
  const cells = useMemo(() => {
    if (!context) return [];
    return Array.from(
      { length: slotCount },
      (_, i) => firstMinute + i * 30,
    ).flatMap((minute) =>
      columns
        .split(",")
        .map(Number)
        .map((count) => {
          const time = at(date, hm(minute)).toISOString();
          return admissionCell(time, plan, count, context);
        }),
    );
    // A serialized value prevents IndexedDB subscriptions from retriggering identical calculations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey, date, plan, columns]);
  const persistence = JSON.stringify(cells.map((c) => c.row));
  useEffect(() => {
    if (!cells.length) return;
    saveRestrictions(
      cells.map((c) => c.row),
      store,
    ).catch((e) => setError(message(e)));
  }, [persistence]);
  const stored = new Map(data.restrictions.map((r) => [r.id, r]));
  const count = Number(lookupPeople);
  const validPeople =
    lookupPeople.trim() !== "" && Number.isSafeInteger(count) && count > 0;
  const minute = Math.floor(jst(now).minute / 30) * 30;
  const lookupAt = at(date, hm(minute)).toISOString();
  const exactManual = activeManual(
    stored.get(restrictionId(lookupAt, lookupPlan, count)),
    now,
  );
  // Explicit person-count settings survive even when the extra column is hidden.
  // Otherwise match an extra column or the table's standard 4+ category.
  const lookupCount =
    lookupPlan !== "mafu" &&
    lookupPlan !== "zero" &&
    count >= 4 &&
    !people.includes(count) &&
    !exactManual
      ? 4
      : count;
  const lookupCell = useMemo(
    () =>
      context && validPeople
        ? admissionCell(lookupAt, lookupPlan, lookupCount, context)
        : null,
    [contextKey, lookupAt, lookupPlan, lookupCount, validPeople],
  );
  const lookup = lookupCell
    ? displayedCell(lookupCell, stored.get(lookupCell.row.id), now)
    : null;
  function open(cell: Cell) {
    const { row } = displayedCell(cell, stored.get(cell.row.id), now);
    setSelected({ ...cell, row });
    setFinal(row.final);
    setReason(row.manual ? row.reason : "");
    setError("");
  }
  async function save() {
    if (!selected) return;
    setSaving(true);
    try {
      await overrideRestriction(selected.row, final, reason, store);
      setSelected(null);
      toast("スタッフの設定を保存しました。再予測後も有効期限まで保持します。");
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="ADMISSION PLANNER"
        title="新規受付制限"
        description="30分ごと・プランと人数別に、受付時間の目安を比較します。"
        action={
          <span className="badge green">
            <SlidersHorizontal size={14} /> スタッフが最終決定
          </span>
        }
      />
      <Notice>
        「制限なし」はAIによる追加制限なし。料金・予測が不足する時間は「要確認」と表示します。AIだけで受付を拒否しません。
      </Notice>
      <Card title="いまの受付制限" className="admission-lookup">
        <div className="admission-lookup-grid">
          <Field label="プラン">
            <select
              aria-label="いまの受付制限のプラン"
              value={lookupPlan}
              onChange={(e) => setLookupPlan(e.target.value as Plan)}
            >
              {Object.entries(planNames)
                .filter(([id]) => id !== "morning")
                .map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="利用人数" hint="1人以上の整数を入力">
            <input
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              value={lookupPeople}
              aria-invalid={!validPeople}
              onChange={(e) => setLookupPeople(e.target.value)}
            />
          </Field>
          <div
            className="admission-lookup-answer"
            aria-live="polite"
            aria-atomic="true"
          >
            <small className="muted">
              対象日 {date} · {hm(minute)}〜{hm(minute + 30)} の受付
            </small>
            {validPeople ? (
              <>
                <div className={`limit-cell ${lookup?.tone ?? "review"}`}>
                  <strong data-testid="admission-lookup-result">
                    {lookup?.row.manual ? (
                      <Hand size={18} aria-label="手動設定" />
                    ) : null}
                    {lookup && lookup.row.final > 0 && lookup.text !== "要確認"
                      ? `${lookup.row.final}分まで`
                      : (lookup?.text ?? "要確認")}
                  </strong>
                </div>
                <small className="muted">
                  {lookup?.row.manual ? "スタッフの手動設定を反映。" : ""}
                  {lookupCell
                    ? lookup?.row.manual
                      ? lookup.row.reason
                      : lookupCell.result.reason
                    : "実測を入力すると判定できます。"}
                  {lookupCount !== count ? "（表の4人以上の区分）" : ""}
                </small>
              </>
            ) : (
              <p className="error-text">
                利用人数を1人以上の整数で入力してください。
              </p>
            )}
          </div>
        </div>
      </Card>
      <Card>
        <div className="filters">
          <Field label="プラン">
            <select
              value={plan}
              onChange={(e) => setPlan(e.target.value as Plan)}
            >
              {Object.entries(planNames)
                .filter(([id]) => id !== "morning")
                .map(([id, name]) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="さらに人数を追加" hint="人数の上限は設けていません">
            <input
              type="number"
              min="5"
              inputMode="numeric"
              placeholder="例：6"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
            />
          </Field>
          <div className="filter-note">
            <span className="dot predicted" />
            AI推奨 <span className="dot manual" />
            手動変更
          </div>
        </div>
        <ErrorText error={!selected ? error : ""} />
        {!context ? (
          <div className="empty">
            <strong>実測を入力すると制限表を生成します。</strong>
            <p>空室数・退室予定と、有効な料金設定が必要です。</p>
          </div>
        ) : (
          <div className="table-scroll restriction-table">
            <table>
              <thead>
                <tr>
                  <th>受付時刻</th>
                  {people.map((p) => (
                    <th key={p}>
                      {p}人
                      {p === 4 && plan !== "zero" && plan !== "mafu"
                        ? "以上"
                        : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: slotCount }, (_, i) => i).map((i) => (
                  <tr key={i}>
                    <th>{hm(firstMinute + i * 30)}</th>
                    {people.map((p, col) => {
                      const cell = cells[i * people.length + col];
                      const display = displayedCell(
                        cell,
                        stored.get(cell.row.id),
                        now,
                      );
                      const saved = display.row;
                      return (
                        <td key={p}>
                          <button
                            className={`limit-cell ${display.tone}`}
                            onClick={() => open(cell)}
                          >
                            <span>
                              {saved.manual ? <Hand size={13} /> : null}
                              {display.text}
                            </span>
                            <ChevronRight size={13} />
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          セルをタップすると候補ごとの推定売上・機会損失・仮定を確認できます。通常プランは1〜3人を個別最適化、4人以上は原則制限なし。まふ・ZEROカラは2人以上を人数別に比較します。
        </p>
      </Card>
      {selected ? (
        <Modal
          title={`${hm(new Date(selected.row.at).getUTCHours() * 60 + new Date(selected.row.at).getUTCMinutes() + 540)} · ${planNames[selected.row.plan]} · ${selected.row.people}人`}
          onClose={() => setSelected(null)}
        >
          <div className="decision-summary">
            <span>AI推奨</span>
            <strong>
              {selected.result.review
                ? "判断困難・要確認"
                : limitText(selected.row.ai)}
            </strong>
            <p>{selected.result.reason}</p>
          </div>
          {selected.result.point ? (
            <p>
              予測空室 約{selected.result.point.vacant}室（幅{" "}
              {selected.result.point.low}〜{selected.result.point.high}
              室）・満室リスク 約{Math.round(selected.result.point.risk * 100)}%
            </p>
          ) : null}
          <Candidates items={selected.result.candidates} />
          <ul className="assumptions">
            {selected.result.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <div className="form-grid">
            <Field label="スタッフの最終設定">
              <select
                value={final}
                onChange={(e) => setFinal(Number(e.target.value))}
              >
                <option value="0">制限なし</option>
                <option value="-1">受付不可</option>
                {Array.from({ length: 23 }, (_, i) => 60 + i * 30).map((n) => (
                  <option key={n} value={n}>
                    {n}分
                  </option>
                ))}
              </select>
            </Field>
            <Field label="変更理由（任意）">
              <input
                list="admission-reasons"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="選択または自由入力"
              />
              <datalist id="admission-reasons">
                <option>予約・団体客に対応</option>
                <option>現場の混雑状況を考慮</option>
                <option>料金条件を確認済み</option>
              </datalist>
            </Field>
          </div>
          <ErrorText error={error} />
          <div className="form-actions">
            {selected.row.manual ? (
              <button
                className="secondary"
                onClick={async () => {
                  try {
                    await releaseRestriction(selected.row.id, store);
                    setSelected(null);
                    toast("手動変更を解除しました。");
                  } catch (e) {
                    setError(message(e));
                  }
                }}
              >
                <RefreshCw size={15} />
                手動変更を解除
              </button>
            ) : null}
            <button className="primary" disabled={saving} onClick={save}>
              最終設定を保存
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
