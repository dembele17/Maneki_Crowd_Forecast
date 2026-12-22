import { useRuntime } from "../runtime";
import { useState } from "react";
import { BarChart3, RefreshCw } from "lucide-react";
import {
  Card,
  PageTitle,
  Notice,
  Empty,
  ErrorText,
  message,
} from "../components/ui";
import { observedAccuracy, metrics } from "../domain/forecast";
import type { AppData } from "../data/useStore";
import type { Model } from "../domain/schema";
import { compute } from "../data/worker";
import { audit } from "../data/db";
import { stamp } from "../domain/time";
import {
  recordsAtOrBefore,
  issuedAtOrBefore,
  modelAtOrBefore,
} from "../domain/as-of";
export default function Analysis({
  data,
  toast,
}: {
  data: AppData;
  toast: (s: string) => void;
}) {
  const runtime = useRuntime();
  const db = runtime.store;
  const asOf = runtime.now();
  const observations = recordsAtOrBefore(data.observations, asOf);
  const forecasts = issuedAtOrBefore(data.forecasts, asOf);
  const models = issuedAtOrBefore(data.models, asOf);
  const score = observedAccuracy(forecasts, observations, asOf);
  const weeks = [...new Set(score.rows.map((r) => r.week))].sort();
  const model = modelAtOrBefore(data.models, data.settings.modelId, asOf);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function retrain() {
    if (!model) return;
    setBusy(true);
    setError("");
    try {
      const cutoff = runtime.now();
      const result = await compute<Model>({
        type: "train",
        now: cutoff.toISOString(),
        mode: runtime.mode,
        observations: recordsAtOrBefore(data.observations, cutoff),
        pos: recordsAtOrBefore(data.pos, cutoff),
        settings: data.settings,
        model,
      });
      await db.transaction(
        "rw",
        [db.models, db.settings, db.audit],
        async () => {
          await db.models.add(result);
          if (result.accepted)
            await db.settings.update("app", { modelId: result.id });
          await audit(
            db,
            "models",
            result.id,
            "手動モデル比較",
            model.id,
            result,
          );
        },
      );
      toast(result.reason);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="MODEL INSIGHTS"
        title="AI分析"
        description="予測の実力と不確実性を、実測データで確かめます。"
        action={
          <button className="secondary" disabled={busy} onClick={retrain}>
            <RefreshCw size={16} />
            {busy ? "端末内で学習中…" : "モデルを比較・更新"}
          </button>
        }
      />
      <ErrorText error={error} />
      <Notice tone="green">
        学習・推論はこの端末内のWeb Workerで実行します。外部AI
        APIとPOSシステムへの接続はありません。
      </Notice>
      <div className="stats-grid">
        <div className="stat">
          <div className="stat-top">
            MAE（平均絶対誤差）
            <BarChart3 size={18} />
          </div>
          <div className="stat-value">
            {score.mae?.toFixed(2) ?? "—"}
            <small>室</small>
          </div>
          <div className="stat-note">事前発行した30分先予測のみ</div>
        </div>
        <div className="stat">
          <div className="stat-top">RMSE</div>
          <div className="stat-value">
            {score.rmse?.toFixed(2) ?? "—"}
            <small>室</small>
          </div>
          <div className="stat-note">大きな誤差を重く評価</div>
        </div>
        <div className="stat">
          <div className="stat-top">学習対象の実測</div>
          <div className="stat-value">
            {observations.filter((o) => o.source === "manual").length}
            <small>件</small>
          </div>
          <div className="stat-note">欠測・延長判断履歴は除外</div>
        </div>
        <div className="stat">
          <div className="stat-top">精度の評価対象</div>
          <div className="stat-value">
            {score.n}
            <small>件</small>
          </div>
          <div className="stat-note">後から入力した過去予測は除外</div>
        </div>
      </div>
      <div className="two-columns">
        <Card title="稼働中のモデル" eyebrow="ACTIVE MODEL">
          <div className="model-summary">
            <span className="badge green">
              {model?.kind === "ridge"
                ? "軽量リッジ回帰"
                : "経験則・統計ベースライン"}
            </span>
            <h3>
              {model?.kind === "ridge"
                ? "実測から学ぶ混雑予測"
                : "スタッフの経験則を事前知識として使用"}
            </h3>
            <p className="muted">{model?.reason}</p>
          </div>
          <dl className="definition-list">
            <div>
              <dt>更新日時</dt>
              <dd>
                {model
                  ? model.kind === "prior" &&
                    Date.parse(model.createdAt) > asOf.getTime()
                    ? "初期モデル（実測学習なし）"
                    : stamp(model.createdAt)
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>学習データ</dt>
              <dd>{model?.samples ?? 0}件</dd>
            </div>
            <div>
              <dt>時系列評価MAE</dt>
              <dd>
                {model?.mae?.toFixed(2) ?? "未評価"}{" "}
                {model?.mae !== null ? "室" : ""}
              </dd>
            </div>
            <div>
              <dt>ベースラインMAE</dt>
              <dd>{model?.baselineMae?.toFixed(2) ?? "未評価"}</dd>
            </div>
          </dl>
          <p className="muted small">
            {runtime.mode === "test"
              ? "4日・80件以上のテスト実測が必要です。"
              : "4土曜日・80件以上の実測が必要です。"}
            週単位の時系列分割でMAE・RMSEを比較し、悪化するモデルは採用しません。毎週日曜0:00以降、起動中または次回起動時に処理します。
          </p>
        </Card>
        <Card title="予測の前提と限界" eyebrow="UNCERTAINTY">
          <ul className="assumptions">
            <li>
              15時・21時に満室になりやすく、17時・23時頃に緩和するという経験則を初期値に使用しています。
            </li>
            <li>
              予測幅と満室リスクは近似推定で、保証された信頼区間や確率ではありません。
            </li>
            <li>
              退室予定は延長等で変動します。実現率は設定画面で変更できます。
            </li>
            <li>
              POS売上は精算時に観測されます。来店時売上や、来店組数ではありません。
            </li>
            <li>
              来店組数・人数分布・機会損失は未観測で、設定した仮定に依存します。
            </li>
            <li>
              延長判断履歴には選択バイアスがあるため、学習に使用しません。
            </li>
          </ul>
        </Card>
      </div>
      <Card title="週ごとの予測精度">
        {!weeks.length ? (
          <Empty title="評価に使える予測と実測がまだありません">
            予測の発行後、対象時刻の実測を入力すると評価します。過去の入力から精度を捏造しません。
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>対象土曜日</th>
                  <th>評価件数</th>
                  <th>MAE</th>
                  <th>RMSE</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map((w) => {
                  const rows = score.rows.filter((r) => r.week === w);
                  const m = metrics(
                    rows.map((r) => r.actual),
                    rows.map((r) => r.predicted),
                  );
                  return (
                    <tr key={w}>
                      <th>{w}</th>
                      <td>{m.n}</td>
                      <td>{m.mae?.toFixed(2)}室</td>
                      <td>{m.rmse?.toFixed(2)}室</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="予測と実測の比較">
        {!score.rows.length ? (
          <Empty title="比較データがありません" />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>対象時刻（JST）</th>
                  <th>予測空室</th>
                  <th>実測空室</th>
                  <th>絶対誤差</th>
                </tr>
              </thead>
              <tbody>
                {[...score.rows]
                  .reverse()
                  .slice(0, 100)
                  .map((r) => (
                    <tr key={r.at}>
                      <th>{stamp(r.at)}</th>
                      <td>{r.predicted}室</td>
                      <td>{r.actual}室</td>
                      <td>{Math.abs(r.actual - r.predicted).toFixed(1)}室</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="モデル更新履歴">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>比較日時</th>
                <th>モデル</th>
                <th>件数</th>
                <th>MAE / RMSE</th>
                <th>結果</th>
                <th>理由</th>
              </tr>
            </thead>
            <tbody>
              {[...models].reverse().map((m) => (
                <tr key={m.id}>
                  <th>{stamp(m.createdAt)}</th>
                  <td>{m.kind === "prior" ? "初期モデル" : "リッジ回帰"}</td>
                  <td>{m.samples}</td>
                  <td>
                    {m.mae?.toFixed(2) ?? "—"} / {m.rmse?.toFixed(2) ?? "—"}
                  </td>
                  <td>
                    <span className={`badge ${m.accepted ? "green" : ""}`}>
                      {m.accepted ? "採用" : "現行維持"}
                    </span>
                  </td>
                  <td>{m.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
