import { useRuntime } from "../runtime";
import { useState, type FormEvent } from "react";
import { Save, Pencil, Trash2 } from "lucide-react";
import {
  Card,
  PageTitle,
  Notice,
  Field,
  ErrorText,
  Empty,
  message,
  yen,
} from "../components/ui";
import {
  saveObservation,
  savePos,
  deleteObservation,
  posIncrements,
} from "../data/db";
import type { AppData } from "../data/useStore";
import type { Observation, Pos } from "../domain/schema";
import { at, hm, iso, jst, stamp, uid } from "../domain/time";
import { occupiedRooms, occupiedRoomsHint } from "../domain/rooms";
export default function Input({
  data,
  date,
  toast,
}: {
  data: AppData;
  date: string;
  toast: (s: string) => void;
}) {
  const { store, now, mode } = useRuntime();
  const test = mode === "test";
  const t = jst(now());
  const firstMinute = test ? 0 : 720,
    lastMinute = test ? 1410 : 1380;
  const slots = Array.from(
    { length: test ? 48 : 23 },
    (_, i) => firstMinute + i * 30,
  );
  const [slot, setSlot] = useState(
    hm(
      Math.max(
        firstMinute,
        Math.min(lastMinute, Math.floor(t.minute / 30) * 30),
      ),
    ),
  );
  const [vacant, setVacant] = useState(""),
    [departures, setDepartures] = useState(""),
    [total, setTotal] = useState(""),
    [posTime, setPosTime] = useState(
      hm(Math.max(firstMinute, Math.min(test ? 1439 : 1380, t.minute))),
    );
  const [reset, setReset] = useState(false),
    [editing, setEditing] = useState<Observation | null>(null),
    [editingPos, setEditingPos] = useState<Pos | null>(null),
    [error, setError] = useState(""),
    [posError, setPosError] = useState(""),
    [busy, setBusy] = useState(false);
  const occupied = occupiedRooms(vacant);
  const observations = data.observations.filter((o) => jst(o.at).date === date);
  const sales = data.pos.filter((p) => jst(p.at).date === date);
  const increments = posIncrements(sales);
  const taken = new Set(
    observations
      .filter((o) => o.source === "manual")
      .map((o) => jst(o.at).minute),
  );
  const missing = slots.filter(
    (m) => !taken.has(m) && at(date, hm(m)).getTime() <= now().getTime(),
  );
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const target =
        editing?.source === "extension"
          ? editing.at
          : at(date, slot).toISOString();
      if (new Date(target).getTime() > now().getTime())
        throw new Error("未来の時刻を実測として登録できません");
      await saveObservation(
        {
          id: editing?.id ?? uid(),
          at: target,
          vacant: Number(vacant),
          departures: Number(departures),
          source: editing?.source ?? "manual",
          createdAt: editing?.createdAt ?? iso(now()),
          updatedAt: iso(now()),
        },
        store,
      );
      setEditing(null);
      setVacant("");
      setDepartures("");
      toast("実測を保存しました。予測を更新します。");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function submitPos(e: FormEvent) {
    e.preventDefault();
    setPosError("");
    try {
      const target = at(date, posTime).toISOString();
      if (new Date(target).getTime() > now().getTime())
        throw new Error("未来の売上は登録できません");
      await savePos(
        {
          id: editingPos?.id ?? uid(),
          at: target,
          total: Number(total),
          reset,
          createdAt: editingPos?.createdAt ?? iso(now()),
          updatedAt: iso(now()),
        },
        store,
      );
      setEditingPos(null);
      setTotal("");
      setReset(false);
      toast("POS累計売上を保存しました。");
    } catch (e) {
      setPosError(message(e));
    }
  }
  async function remove(row: Observation) {
    if (
      !window.confirm(
        `${stamp(row.at)} の実測を削除しますか？ 修正前の値は監査履歴に残ります。`,
      )
    )
      return;
    try {
      await deleteObservation(row.id, store);
      toast("実測を削除しました。監査履歴は保持しています。");
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="MEASUREMENTS"
        title="データ入力"
        description="30分ごとの実測と、約1時間ごとのPOS累計売上を記録します。"
      />
      <Notice>
        {test
          ? "テスト専用入力：曜日・時間帯の制限なし。指定した仮想日時を基準に保存します。"
          : "対象：土曜日12:00〜23:00。日付は画面上部で選択できます。"}
        欠測は空欄のまま保持します。
      </Notice>
      <div className="two-columns">
        <Card
          title={editing ? "空室実測を修正" : "空室・退室予定"}
          eyebrow="ROOM STATUS"
        >
          <form onSubmit={submit}>
            <div className="form-grid">
              <Field label="対象時間帯">
                <select
                  value={slot}
                  disabled={editing?.source === "extension"}
                  onChange={(e) => setSlot(e.target.value)}
                >
                  {slots.map(hm).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </Field>
              <Field label="空室数（室）">
                <input
                  type="number"
                  required
                  min="0"
                  max="46"
                  inputMode="numeric"
                  value={vacant}
                  onChange={(e) => setVacant(e.target.value)}
                />
              </Field>
              <Field
                label="今後30分以内の退室予定（室）"
                hint={occupiedRoomsHint(occupied)}
              >
                <input
                  type="number"
                  required
                  min="0"
                  max={occupied ?? undefined}
                  value={departures}
                  onChange={(e) => setDepartures(e.target.value)}
                  inputMode="numeric"
                />
              </Field>
            </div>
            <ErrorText error={error} />
            <div className="form-actions">
              {editing ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setEditing(null);
                    setVacant("");
                    setDepartures("");
                  }}
                >
                  修正をやめる
                </button>
              ) : null}
              <button className="primary" disabled={busy}>
                <Save size={17} />
                {busy ? "保存中…" : editing ? "修正を保存" : "実測を保存"}
              </button>
            </div>
          </form>
        </Card>
        <Card
          title={editingPos ? "POS累計を修正" : "POS累計売上"}
          eyebrow="SETTLED SALES"
        >
          <form onSubmit={submitPos}>
            <div className="form-grid">
              <Field label="売上確認時刻">
                <input
                  type="time"
                  min={test ? "00:00" : "12:00"}
                  max={test ? "23:59" : "23:00"}
                  required
                  value={posTime}
                  onChange={(e) => setPosTime(e.target.value)}
                />
              </Field>
              <Field label="POS累計売上（円）">
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  required
                  value={total}
                  onChange={(e) => setTotal(e.target.value)}
                />
              </Field>
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={reset}
                onChange={(e) => setReset(e.target.checked)}
              />
              累計リセットを確認した
            </label>
            <p className="muted">
              売上は精算時に計上されます。累計減少はリセット確認が必要で、その区間の売上差分は計算しません。
            </p>
            <ErrorText error={posError} />
            <div className="form-actions">
              {editingPos ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setEditingPos(null);
                    setTotal("");
                  }}
                >
                  修正をやめる
                </button>
              ) : null}
              <button className="primary">
                <Save size={17} />
                売上を保存
              </button>
            </div>
          </form>
        </Card>
      </div>
      <Card
        title="選択日の入力履歴"
        action={
          <span className="badge">
            実測 {observations.length}件 / 30分枠 {slots.length}枠
          </span>
        }
      >
        {missing.length ? (
          <p className="muted">未入力枠：{missing.map(hm).join("・")}</p>
        ) : null}
        {!observations.length ? (
          <Empty title="まだ実測記録がありません" />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>対象時刻（JST）</th>
                  <th>空室</th>
                  <th>使用中</th>
                  <th>退室予定</th>
                  <th>更新日時</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {[...observations].reverse().map((o) => (
                  <tr key={o.id}>
                    <th>
                      {stamp(o.at)}{" "}
                      {o.source === "extension" ? (
                        <span className="badge">延長時確認</span>
                      ) : null}
                    </th>
                    <td>{o.vacant}室</td>
                    <td>{46 - o.vacant}室</td>
                    <td>{o.departures}室</td>
                    <td>{stamp(o.updatedAt)}</td>
                    <td>
                      <div className="inline-actions">
                        <button
                          className="icon-button"
                          aria-label={`${stamp(o.at)}の実測を修正`}
                          onClick={() => {
                            setEditing(o);
                            setVacant(String(o.vacant));
                            setDepartures(String(o.departures));
                            setSlot(hm(jst(o.at).minute));
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          <Pencil size={17} />
                        </button>
                        <button
                          className="icon-button"
                          aria-label={`${stamp(o.at)}の実測を削除`}
                          onClick={() => remove(o)}
                        >
                          <Trash2 size={17} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="POS売上履歴">
        {!sales.length ? (
          <Empty title="POS累計はまだ入力されていません" />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>確認時刻</th>
                  <th>累計売上</th>
                  <th>前回差分</th>
                  <th>リセット</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((p, i) => (
                  <tr key={p.id}>
                    <th>{stamp(p.at)}</th>
                    <td>{yen(p.total)}</td>
                    <td>
                      {increments[i].amount === null
                        ? "—（不明）"
                        : yen(increments[i].amount!)}
                    </td>
                    <td>{p.reset ? "確認済み" : "なし"}</td>
                    <td>
                      <button
                        className="icon-button"
                        aria-label={`${stamp(p.at)}のPOSを修正`}
                        onClick={() => {
                          setEditingPos(p);
                          setTotal(String(p.total));
                          setPosTime(hm(jst(p.at).minute));
                          setReset(p.reset);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        <Pencil size={17} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
