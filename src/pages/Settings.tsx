import { useRuntime } from "../runtime";
import { useState, type FormEvent } from "react";
import {
  Download,
  Upload,
  Copy,
  Plus,
  Pencil,
  Save,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { AppData } from "../data/useStore";
import type {
  Rate,
  DrinkRates,
  Settings as SettingsType,
  Plan,
  Drink,
} from "../domain/schema";
import { settingsSchema, drinks } from "../domain/schema";
import {
  Card,
  PageTitle,
  Notice,
  Field,
  Modal,
  ErrorText,
  Empty,
  message,
  yen,
} from "../components/ui";
import { planNames, drinkNames } from "../domain/pricing";
import {
  saveRates,
  rateCsv,
  previewRateImport,
  saveRateImport,
  copyPreviousMonth,
} from "../data/rates";
import { audit } from "../data/db";
import {
  createSnapshot,
  downloadFile,
  restoreBackup,
  validateBackup,
  confirmExternalBackup,
} from "../data/backup";
import { activateUpdate, type PwaState } from "../pwa";
import { hm, jst, stamp, uid } from "../domain/time";
import { RATE_CLARIFICATION_VERSION } from "../domain/confirmed-rate-rules";
function minutes(v: string) {
  const [h, m] = v.split(":").map(Number);
  return h * 60 + m;
}
export default function Settings({
  data,
  pwa,
  toast,
}: {
  data: AppData;
  pwa: PwaState;
  toast: (s: string) => void;
}) {
  const runtime = useRuntime();
  const db = runtime.store;
  const [tab, setTab] = useState("rates"),
    [editing, setEditing] = useState<Rate | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState<SettingsType>(structuredClone(data.settings)),
    [preview, setPreview] = useState<Rate[] | null>(null),
    [previewDrinks, setPreviewDrinks] = useState<DrinkRates | null>(null),
    [month, setMonth] = useState(jst(runtime.now()).date.slice(0, 7)),
    [restore, setRestore] = useState<{
      payload: string;
      summary: string;
    } | null>(null),
    [exportId, setExportId] = useState(""),
    [externalSaved, setExternalSaved] = useState(false),
    [persisted, setPersisted] = useState<boolean | null>(null);
  const tabs = [
    ["rates", "料金表"],
    ["model", "モデル・仮定"],
    ["backup", "バックアップ・復元"],
    ["audit", "操作履歴"],
    ["update", "アプリ更新"],
  ];
  async function task(work: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    await task(async () => {
      const parsed = settingsSchema.parse({
        ...data.settings,
        ...draft,
        modelId: data.settings.modelId,
        lastMaintenance: data.settings.lastMaintenance,
        lastExternalBackup: data.settings.lastExternalBackup,
      });
      await db.transaction("rw", [db.settings, db.audit], async () => {
        await db.settings.put(parsed);
        await audit(db, "settings", "app", "設定変更", data.settings, parsed);
      });
      toast("設定を保存しました。予測を更新します。");
    });
  }
  async function exportSnapshot() {
    await task(async () => {
      const snapshot = await createSnapshot(db);
      downloadFile(
        `maneki-${runtime.mode === "test" ? "test-" : ""}backup-${jst(snapshot.createdAt).date}-${snapshot.id.slice(0, 8)}.json`,
        snapshot.payload,
      );
      setExportId(snapshot.id);
      setExternalSaved(false);
      toast(
        "バックアップを作成しました。iCloud Drive等に保存後「保存完了」を押してください。",
      );
    });
  }
  function newRate() {
    setEditing({
      id: uid(),
      plan: "morning",
      name: "朝うた",
      price: 0,
      from: `${month}-01`,
      to: new Date(
        Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0),
      )
        .toISOString()
        .slice(0, 10),
      start: 0,
      end: 719,
      billingStart: 0,
      billingEnd: 720,
      crossing: "unknown",
      mode: "per30",
      minPeople: 1,
      maxMinutes: null,
      endMinute: null,
      confirmed: false,
      note: "店舗で実際の料金と適用条件を確認して登録してください。",
      extension: "unknown",
      extensionPer30: null,
      allowedDrinks: ["bar"],
      specialDrinks: null,
      clarificationVersion: RATE_CLARIFICATION_VERSION,
    });
  }
  return (
    <>
      <PageTitle
        eyebrow="SETTINGS & MANAGEMENT"
        title="設定・管理"
        description="料金・モデル・データを、この端末で管理します。"
      />
      <div className="tabs" role="tablist" aria-label="設定メニュー">
        {tabs.map(([id, name]) => (
          <button
            role="tab"
            aria-selected={tab === id}
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => {
              setTab(id);
              setError("");
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <ErrorText error={error} />
      {tab === "rates" ? (
        <>
          <Notice>
            店舗確認を反映済み：夜フリーの受付開始は17:00、まふのコース料金は室料への追加料金です。初期料金は料金表.xlsxと照合済みです。有効期間は2026年10月として仮登録しています。営業前に期間・適用資格を確認してください。
          </Notice>
          <Card
            title="土日祝・会員料金"
            action={
              <button className="secondary" onClick={newRate}>
                <Plus size={16} />
                料金を追加
              </button>
            }
          >
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>プラン</th>
                    <th>税込・1名</th>
                    <th>受付時間</th>
                    <th>有効期間</th>
                    <th>状態</th>
                    <th>編集</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.rates]
                    .sort(
                      (a, b) =>
                        a.plan.localeCompare(b.plan) ||
                        a.from.localeCompare(b.from),
                    )
                    .map((r) => (
                      <tr key={r.id}>
                        <th>{r.name}</th>
                        <td>
                          {yen(r.price)}
                          {r.mode === "per30" ? "/30分" : ""}
                        </td>
                        <td>
                          {hm(r.start)}〜{hm(r.end)}
                        </td>
                        <td>
                          {r.from}
                          <br />〜{r.to}
                        </td>
                        <td>
                          <span
                            className={`badge ${r.confirmed ? "green" : "amber"}`}
                          >
                            {r.confirmed ? "登録済み" : "条件未確認"}
                          </span>
                        </td>
                        <td>
                          <button
                            className="icon-button"
                            aria-label={`${r.name}の料金を編集`}
                            onClick={() => setEditing(structuredClone(r))}
                          >
                            <Pencil size={17} />
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">
              受付時間と利用終了時刻・通常30分料金の課金時間帯は別々に設定します。朝うたや23時以降の料金は、確認後に追加・編集してください。
            </p>
          </Card>
          <Card title="料金インポート・前月コピー">
            <div className="button-row">
              <button
                className="secondary"
                onClick={() =>
                  downloadFile(
                    "maneki-rates-template.csv",
                    rateCsv(data.rates),
                    "text/csv;charset=utf-8",
                  )
                }
              >
                <Download size={16} />
                CSVテンプレート
              </button>
              <label className="secondary file-button">
                <Upload size={16} />
                Excel・CSVを読み込む
                <input
                  type="file"
                  accept=".csv,.xlsx"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file)
                      task(async () => {
                        if (file.size > 10 * 1024 * 1024)
                          throw new Error(
                            "料金ファイルは10MB以下にしてください",
                          );
                        const imported = await previewRateImport(
                          file,
                          data.rates,
                        );
                        setPreview(imported.rates);
                        setPreviewDrinks(imported.drinks);
                      });
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <p className="muted small">
              提供された料金表.xlsxの複数セクション書式と、テンプレート書式に対応しています。テンプレートは先頭シートの1行目を見出しとし、プラン・料金・開始・終了・有効開始・有効終了の列を使用。開始・終了は0:00からの分数です。原本書式からはドリンク料金も読み取ります。取込結果を確認してください。取込直後は条件未確認となります。
            </p>
            <div className="button-row">
              <Field label="コピー先の月">
                <input
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                />
              </Field>
              <button
                className="secondary"
                onClick={() => {
                  try {
                    setPreview(copyPreviousMonth(data.rates, month));
                    setPreviewDrinks(null);
                  } catch (e) {
                    setError(message(e));
                  }
                }}
              >
                <Copy size={16} />
                前月からコピー
              </button>
            </div>
          </Card>
          <Card title="ドリンク料金（税込・1名）">
            <form onSubmit={saveSettings}>
              <div className="form-grid three">
                {Object.entries(draft.drinks).map(([key, value]) => (
                  <Field
                    key={key}
                    label={
                      key.endsWith("Flat")
                        ? `${drinkNames[key.slice(0, -4) as Drink]} / フリータイム`
                        : `${drinkNames[key as Drink]} / ${key === "bar" || key === "zeroBar" ? "利用1回" : "30分"}`
                    }
                  >
                    <input
                      type="number"
                      min="0"
                      required
                      value={value}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          drinks: {
                            ...draft.drinks,
                            [key]: Number(e.target.value),
                          },
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
              <p className="muted small">
                ドリンクバーは延長時に再課金しません。まふの飲み放題はプラン別コース料金が必要です。
              </p>
              <button className="primary" disabled={busy}>
                <Save size={16} />
                ドリンク料金を保存
              </button>
            </form>
          </Card>
        </>
      ) : null}
      {tab === "model" ? (
        <>
          <Notice>
            ここに登録する需要は、学習済みの事実ではありません。受付・延長の推奨値は仮定によって変わります。
          </Notice>
          <Card title="需要と退室の仮定">
            <form onSubmit={saveSettings}>
              <div className="form-grid">
                <Field label="30分あたりの想定来店組数">
                  <input
                    type="number"
                    min="0"
                    max="46"
                    step="0.1"
                    required
                    value={draft.demandPerSlot}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        demandPerSlot: Number(e.target.value),
                      })
                    }
                  />
                </Field>
                <Field label="想定平均グループ人数">
                  <input
                    type="number"
                    min="1"
                    step="0.1"
                    required
                    value={draft.averagePeople}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        averagePeople: Number(e.target.value),
                      })
                    }
                  />
                </Field>
                <Field label="想定滞在時間（分）">
                  <input
                    type="number"
                    min="30"
                    max="720"
                    step="30"
                    required
                    value={draft.averageStay}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        averageStay: Number(e.target.value),
                      })
                    }
                  />
                </Field>
                <Field label="退室予定の実現率（0〜1）">
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    required
                    value={draft.departureProbability}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        departureProbability: Number(e.target.value),
                      })
                    }
                  />
                </Field>
              </div>
              <button className="primary" disabled={busy}>
                仮定を保存
              </button>
            </form>
          </Card>
          <Card title="モデル管理">
            <p>
              稼働モデル：
              {data.models.find((m) => m.id === data.settings.modelId)?.kind ===
              "ridge"
                ? "リッジ回帰"
                : "初期統計モデル"}
            </p>
            <Field label="採用済みモデルへの切り替え">
              <select
                value={data.settings.modelId}
                onChange={(e) => {
                  const id = e.target.value;
                  task(async () => {
                    await db.transaction(
                      "rw",
                      [db.settings, db.audit],
                      async () => {
                        await db.settings.update("app", { modelId: id });
                        await audit(
                          db,
                          "models",
                          id,
                          "モデル手動切替",
                          data.settings.modelId,
                          id,
                        );
                      },
                    );
                    toast("モデルを切り替えました。");
                  });
                }}
              >
                {data.models
                  .filter((m) => m.accepted)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {stamp(m.createdAt)}{" "}
                      {m.kind === "prior" ? "初期モデル" : "リッジ回帰"}
                    </option>
                  ))}
              </select>
            </Field>
            <p className="muted">
              学習比較・精度・不採用理由は「AI分析」で確認できます。
            </p>
          </Card>
        </>
      ) : null}
      {tab === "backup" ? (
        <>
          <Notice>
            毎週日曜0:00以降、起動中または次回起動時にローカルスナップショットを作成し、最新＋過去4回を保持します。端末外への保存はスタッフが手動で行ってください。
          </Notice>
          <Card title="バックアップの外部保存" eyebrow="PROTECT YOUR DATA">
            <p>
              学習モデル、料金、実測、予測、判断履歴、設定をまとめて保存します。
            </p>
            <div className="button-row">
              <button
                className="primary"
                disabled={busy}
                onClick={exportSnapshot}
              >
                <Download size={17} />
                バックアップを作成・保存
              </button>
              {exportId ? (
                <button
                  className="secondary"
                  disabled={busy || externalSaved}
                  onClick={() =>
                    task(async () => {
                      await confirmExternalBackup(exportId, db);
                      setExternalSaved(true);
                      toast("外部保存の完了を記録しました。");
                    })
                  }
                >
                  <ShieldCheck size={16} />
                  {externalSaved ? "保存確認済み" : "iCloud等への保存完了"}
                </button>
              ) : null}
            </div>
            <p className="muted">
              外部保存の最終確認：
              {data.settings.lastExternalBackup
                ? stamp(data.settings.lastExternalBackup)
                : "未確認"}
            </p>
          </Card>
          <Card title="バックアップから復元">
            <p>
              新しいiPadでも、同じアプリからJSONバックアップを読み込めます。
            </p>
            <label className="secondary file-button">
              <Upload size={17} />
              復元ファイルを選択
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file)
                    task(async () => {
                      if (file.size > 50 * 1024 * 1024)
                        throw new Error("バックアップは50MB以下にしてください");
                      const payload = await file.text();
                      const v = await validateBackup(payload, db.mode);
                      setRestore({
                        payload,
                        summary: `作成 ${stamp(v.createdAt)} / 実測 ${v.data.observations.length}件 / モデル ${v.data.models.length}件 / 料金 ${v.data.rates.length}件`,
                      });
                    });
                  e.target.value = "";
                }}
              />
            </label>
            {restore ? (
              <div className="restore-preview">
                <strong>整合性チェック完了</strong>
                <p>{restore.summary}</p>
                <Notice>
                  復元すると現在のデータを置き換えます。復元直前の状態はローカルスナップショットに退避します。監査履歴は保持します。
                </Notice>
                <div className="button-row">
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      task(async () => {
                        await restoreBackup(restore.payload, db);
                        setRestore(null);
                        toast("モデル・料金・履歴・設定を復元しました。");
                      })
                    }
                  >
                    このバックアップで復元
                  </button>
                  <button
                    className="secondary"
                    onClick={() => setRestore(null)}
                  >
                    取り消す
                  </button>
                </div>
              </div>
            ) : null}
          </Card>
          <Card title="ローカルスナップショット">
            {!data.snapshots.length ? (
              <Empty title="スナップショットはまだありません" />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>作成日時</th>
                      <th>端末外への保存確認</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.snapshots.map((s) => (
                      <tr key={s.id}>
                        <th>{stamp(s.createdAt)}</th>
                        <td>{s.externalAt ? stamp(s.externalAt) : "未確認"}</td>
                        <td>
                          <button
                            className="text-button"
                            onClick={() => {
                              downloadFile(
                                `maneki-${runtime.mode === "test" ? "test-" : ""}backup-${s.id.slice(0, 8)}.json`,
                                s.payload,
                              );
                              setExportId(s.id);
                              setExternalSaved(false);
                            }}
                          >
                            ダウンロード <Download size={15} />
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
      ) : null}
      {tab === "audit" ? (
        <Card
          title="操作履歴・修正前後"
          action={<span className="badge">{data.audit.length}件</span>}
        >
          {!data.audit.length ? (
            <Empty title="操作履歴はまだありません" />
          ) : (
            <div className="audit-list">
              {data.audit.slice(0, 200).map((a) => (
                <details key={a.id}>
                  <summary>
                    <span>{stamp(a.at)}</span>
                    <strong>{a.action}</strong>
                    <span className="badge">{a.entity}</span>
                  </summary>
                  <div className="audit-values">
                    <div>
                      <b>変更前</b>
                      <pre>{JSON.stringify(a.before, null, 2)}</pre>
                    </div>
                    <div>
                      <b>変更後</b>
                      <pre>{JSON.stringify(a.after, null, 2)}</pre>
                    </div>
                  </div>
                </details>
              ))}
            </div>
          )}
          <p className="muted small">
            直近200件を表示。全件はバックアップに含まれます。削除・復元時も監査を保持します。
          </p>
        </Card>
      ) : null}
      {tab === "update" ? (
        <>
          <Card title="アプリ更新とオフライン">
            <dl className="definition-list">
              <div>
                <dt>バージョン</dt>
                <dd>1.0.0 / データ形式 v1</dd>
              </div>
              <div>
                <dt>オフライン準備</dt>
                <dd>
                  {pwa.offlineReady
                    ? "完了"
                    : import.meta.env.DEV
                      ? "開発モード（本番ビルドで有効）"
                      : "準備中"}
                </dd>
              </div>
              <div>
                <dt>更新</dt>
                <dd>
                  {pwa.waiting
                    ? "新しいバージョンがあります"
                    : "待機中の更新なし"}
                </dd>
              </div>
            </dl>
            <ErrorText error={pwa.error} />
            <button
              className="secondary"
              disabled={busy || !pwa.registration}
              onClick={() =>
                task(async () => {
                  await pwa.registration?.update();
                  toast("アプリの更新を確認しました。");
                })
              }
            >
              <RefreshCw size={16} />
              更新を確認
            </button>
            {pwa.waiting ? (
              <>
                <Notice>
                  更新前にバックアップを端末外へ保存してください。保存完了を確認してから更新します。
                </Notice>
                <div className="button-row">
                  <button
                    className="secondary"
                    onClick={exportSnapshot}
                    disabled={busy}
                  >
                    1. バックアップを保存
                  </button>
                  <button
                    className="secondary"
                    disabled={!exportId || externalSaved}
                    onClick={() =>
                      task(async () => {
                        await confirmExternalBackup(exportId, db);
                        setExternalSaved(true);
                      })
                    }
                  >
                    2. 外部保存完了
                  </button>
                  <button
                    className="primary"
                    disabled={!externalSaved || !pwa.registration}
                    onClick={() => {
                      try {
                        activateUpdate(pwa.registration!);
                      } catch (e) {
                        setError(message(e));
                      }
                    }}
                  >
                    3. 更新して再読み込み
                  </button>
                </div>
              </>
            ) : null}
          </Card>
          <Card title="iPadのデータ保護">
            <p>
              Safariの共有メニューから「ホーム画面に追加」でインストールしてください。初回はHTTPS接続が必要です。
            </p>
            <button
              className="secondary"
              onClick={() =>
                task(async () => {
                  if (!navigator.storage?.persist)
                    throw new Error(
                      "このブラウザでは永続化リクエストを利用できません。端末外バックアップを継続してください。",
                    );
                  setPersisted(await navigator.storage.persist());
                })
              }
            >
              ストレージの永続化をリクエスト
            </button>
            {persisted !== null ? (
              <p className="muted">
                {persisted
                  ? "永続化が許可されました。"
                  : "永続化は許可されませんでした。端末外バックアップを継続してください。"}
              </p>
            ) : null}
            <p className="muted small">
              アプリを閉じた状態での定時処理は保証しません。Safariデータ削除・端末故障に備え、iCloud
              Drive等へ手動で保存してください。データ移行に失敗してもDBを自動削除しません。
            </p>
          </Card>
        </>
      ) : null}
      {editing ? (
        <Modal
          title={`${editing.name} · 料金編集`}
          onClose={() => setEditing(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              task(async () => {
                await saveRates([editing], db);
                setEditing(null);
                toast("料金と変更履歴を保存しました。");
              });
            }}
          >
            <div className="form-grid">
              <Field label="プラン">
                <select
                  value={editing.plan}
                  onChange={(e) => {
                    const plan = e.target.value as Plan;
                    setEditing({ ...editing, plan, name: planNames[plan] });
                  }}
                >
                  {Object.entries(planNames).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="税込室料（1名）">
                <input
                  type="number"
                  min="0"
                  required
                  value={editing.price}
                  onChange={(e) =>
                    setEditing({ ...editing, price: Number(e.target.value) })
                  }
                />
              </Field>
              <Field label="有効開始日">
                <input
                  type="date"
                  required
                  value={editing.from}
                  onChange={(e) =>
                    setEditing({ ...editing, from: e.target.value })
                  }
                />
              </Field>
              <Field label="有効終了日">
                <input
                  type="date"
                  required
                  value={editing.to}
                  onChange={(e) =>
                    setEditing({ ...editing, to: e.target.value })
                  }
                />
              </Field>
              <Field label="受付開始">
                <input
                  type="time"
                  required
                  value={hm(editing.start)}
                  onChange={(e) =>
                    setEditing({ ...editing, start: minutes(e.target.value) })
                  }
                />
              </Field>
              <Field label="受付終了">
                <input
                  type="time"
                  required
                  value={hm(editing.end)}
                  onChange={(e) =>
                    setEditing({ ...editing, end: minutes(e.target.value) })
                  }
                />
              </Field>
              <Field
                label="通常30分の課金開始（分）"
                hint="0:00からの分数。18:00=1080"
              >
                <input
                  type="number"
                  min="0"
                  max="1439"
                  value={editing.billingStart}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      billingStart: Number(e.target.value),
                    })
                  }
                />
              </Field>
              <Field
                label="通常30分の課金終了（分）"
                hint="23:00=1380、24:00=1440。終了は含まない"
              >
                <input
                  type="number"
                  min="1"
                  max="1440"
                  value={editing.billingEnd}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      billingEnd: Number(e.target.value),
                    })
                  }
                />
              </Field>
              <Field label="料金切替を跨ぐ30分の扱い">
                <select
                  value={editing.crossing}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      crossing: e.target.value as Rate["crossing"],
                    })
                  }
                >
                  <option value="unknown">未確認（計算保留）</option>
                  <option value="start">開始時点の30分料金</option>
                  <option value="higher">跨ぐ時間帯の高い料金</option>
                  <option value="prorate">
                    分割計算・1名の合計を円単位で切上げ
                  </option>
                </select>
              </Field>
              <Field label="室料の単位">
                <select
                  value={editing.mode}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      mode: e.target.value as Rate["mode"],
                    })
                  }
                >
                  <option value="per30">30分ごと</option>
                  <option value="flat">パック・定額</option>
                </select>
              </Field>
              <Field label="最低人数">
                <input
                  type="number"
                  required
                  min={
                    editing.plan === "zero" || editing.plan === "mafu" ? 2 : 1
                  }
                  value={editing.minPeople}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      minPeople: Number(e.target.value),
                    })
                  }
                />
              </Field>
              <Field label="最大利用分数（空欄＝追加制限なし）">
                <input
                  type="number"
                  min="30"
                  step="30"
                  value={editing.maxMinutes ?? ""}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      maxMinutes: e.target.value
                        ? Number(e.target.value)
                        : null,
                    })
                  }
                />
              </Field>
              <Field
                label="利用終了時刻（分・翌日可）"
                hint="翌日05:00=1740。定額プランの終了条件を確認"
              >
                <input
                  type="number"
                  min="0"
                  max="2880"
                  value={editing.endMinute ?? ""}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      endMinute: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                />
              </Field>
              <Field label="延長ルール">
                <select
                  value={editing.extension}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      extension: e.target.value as Rate["extension"],
                    })
                  }
                >
                  <option value="unknown">未確認・専用料金で指定</option>
                  <option value="regular">時間帯別30分料金</option>
                </select>
              </Field>
              <Field label="専用延長室料（1名・30分・任意）">
                <input
                  type="number"
                  min="0"
                  value={editing.extensionPer30 ?? ""}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      extensionPer30: e.target.value
                        ? Number(e.target.value)
                        : null,
                    })
                  }
                />
              </Field>
            </div>
            <p className="field-heading">適用できるドリンク</p>
            <div className="checkbox-grid">
              {drinks.map((d) => (
                <label className="checkbox" key={d}>
                  <input
                    type="checkbox"
                    checked={editing.allowedDrinks.includes(d)}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        allowedDrinks: e.target.checked
                          ? [...editing.allowedDrinks, d]
                          : editing.allowedDrinks.filter((v) => v !== d),
                      })
                    }
                  />
                  {drinkNames[d]}
                </label>
              ))}
            </div>
            {editing.plan === "mafu" || editing.plan === "zero" ? (
              <>
                <p className="muted small">
                  まふは基本室料に、選択したコースの追加料金を加算します。追加料金は1名・利用1回あたりです。通常の30分ごとの飲み放題料金は流用しません。
                </p>
                <div className="form-grid">
                  {drinks.map((d) => (
                    <Field
                      key={d}
                      label={`${drinkNames[d]} 追加料金（1名・利用1回）`}
                    >
                      <input
                        type="number"
                        min="0"
                        value={editing.specialDrinks?.[d] ?? ""}
                        onChange={(e) => {
                          const special = { ...editing.specialDrinks };
                          if (e.target.value === "") delete special[d];
                          else special[d] = Number(e.target.value);
                          setEditing({
                            ...editing,
                            specialDrinks: Object.keys(special).length
                              ? special
                              : null,
                          });
                        }}
                      />
                    </Field>
                  ))}
                </div>
              </>
            ) : null}
            <Field label="条件・資格・不一致の確認メモ">
              <textarea
                rows={3}
                value={editing.note}
                onChange={(e) =>
                  setEditing({ ...editing, note: e.target.value })
                }
              />
            </Field>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={editing.confirmed}
                onChange={(e) =>
                  setEditing({ ...editing, confirmed: e.target.checked })
                }
              />
              原本・適用資格・利用終了・ドリンク条件を店舗で確認した
            </label>
            <ErrorText error={error} />
            <button className="primary" disabled={busy}>
              料金を保存
            </button>
          </form>
        </Modal>
      ) : null}
      {preview ? (
        <Modal title="取込内容の確認" onClose={() => setPreview(null)}>
          <Notice>
            金額・受付時間・有効期間を確認してください。保存後、各プランで適用条件を確認して有効化します。
          </Notice>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>プラン</th>
                  <th>料金</th>
                  <th>受付</th>
                  <th>有効期間</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((r) => (
                  <tr key={r.id}>
                    <th>{r.name}</th>
                    <td>{yen(r.price)}</td>
                    <td>
                      {hm(r.start)}〜{hm(r.end)}
                    </td>
                    <td>
                      {r.from}〜{r.to}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {previewDrinks ? (
            <>
              <h3>ドリンク料金の取込</h3>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>オプション</th>
                      <th>取込料金（1名）</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(previewDrinks).map(([key, value]) => (
                      <tr key={key}>
                        <th>
                          {key.endsWith("Flat")
                            ? `${drinkNames[key.slice(0, -4) as Drink]} フリータイム`
                            : drinkNames[key as Drink]}
                        </th>
                        <td>{yen(value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
          <ErrorText error={error} />
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              task(async () => {
                await saveRateImport(preview, previewDrinks, db);
                if (previewDrinks)
                  setDraft({ ...draft, drinks: previewDrinks });
                setPreview(null);
                toast("料金を取り込みました。条件を確認してください。");
              })
            }
          >
            確認した料金を取り込む
          </button>
        </Modal>
      ) : null}
    </>
  );
}
