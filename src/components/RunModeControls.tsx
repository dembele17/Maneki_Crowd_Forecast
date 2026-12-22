import { useState } from "react";
import { useRuntime } from "../runtime";
import {
  localDateTime,
  parseVirtualDate,
  writeRunSelection,
  requestTestReset,
} from "../data/run-session";
import { stamp } from "../domain/time";
import { ErrorText, Field, message } from "./ui";
export default function RunModeControls() {
  const runtime = useRuntime();
  const test = runtime.mode === "test";
  const [date, setDate] = useState(() => localDateTime(runtime.now())),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  function reload(work: () => void) {
    try {
      setError("");
      work();
      setBusy(true);
      location.reload();
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <section
      className={`run-mode ${test ? "is-test" : ""}`}
      aria-label={test ? "テストモード" : "実行モード"}
    >
      <div className="run-mode-heading">
        <div>
          <strong>{test ? "テストモード" : "通常モード"}</strong>
          <p>
            {test
              ? `仮想日時 ${stamp(runtime.now())} JST / テスト専用データ（指定日時から時計が進みます）`
              : "受付・延長AI：土曜日12:00〜23:00（日本時間）"}
          </p>
        </div>
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            reload(() =>
              writeRunSelection(
                sessionStorage,
                test ? "production" : "test",
                test ? new Date() : parseVirtualDate(date),
              ),
            )
          }
        >
          {test ? "通常モードに戻す" : "テストモードに切替"}
        </button>
      </div>
      <form
        className="run-mode-form"
        onSubmit={(e) => {
          e.preventDefault();
          reload(() =>
            writeRunSelection(sessionStorage, "test", parseVirtualDate(date)),
          );
        }}
      >
        <Field label="仮想日時（日本時間）">
          <input
            type="datetime-local"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        {test ? (
          <>
            <button className="secondary" disabled={busy}>
              仮想日時を適用
            </button>
            <button
              className="secondary"
              type="button"
              disabled={busy}
              onClick={() =>
                reload(() => requestTestReset(sessionStorage, runtime.mode))
              }
            >
              テストデータを一括削除
            </button>
          </>
        ) : (
          <small>テストモードでは曜日・時刻を自由に指定できます。</small>
        )}
      </form>
      <ErrorText error={error} />
    </section>
  );
}
