import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  LayoutDashboard,
  ClipboardPen,
  DoorOpen,
  Clock3,
  ChartNoAxesCombined,
  Settings2,
  Wifi,
  WifiOff,
  ShieldCheck,
  ChevronRight,
  Menu,
  MapPin,
  CheckCircle2,
} from "lucide-react";
import { useStore } from "./data/useStore";
import { useRuntime } from "./runtime";
import RunModeControls from "./components/RunModeControls";
import { aiAvailable, HOURS_MESSAGE } from "./domain/environment";
import { compute } from "./data/worker";
import type { Forecast } from "./domain/schema";
import type { Context } from "./domain/optimization";
import { jst, at, displayDate, clock } from "./domain/time";
import { setupPwa, type PwaState } from "./pwa";
import { Notice, message } from "./components/ui";
import Home from "./pages/Home";
import {
  recordsAtOrBefore,
  latestRecordAtOrBefore,
  modelAtOrBefore,
} from "./domain/as-of";
const Input = lazy(() => import("./pages/Input"));
const Admission = lazy(() => import("./pages/Admission"));
const Extension = lazy(() => import("./pages/Extension"));
const Analysis = lazy(() => import("./pages/Analysis"));
const Settings = lazy(() => import("./pages/Settings"));
const navigation = [
  { id: "home", label: "ホーム", english: "Overview", icon: LayoutDashboard },
  {
    id: "input",
    label: "データ入力",
    english: "Measurements",
    icon: ClipboardPen,
  },
  {
    id: "admission",
    label: "新規受付制限",
    english: "Admission planner",
    icon: DoorOpen,
  },
  {
    id: "extension",
    label: "AI延長判断",
    english: "Extension advisor",
    icon: Clock3,
  },
  {
    id: "analysis",
    label: "AI分析",
    english: "Model insights",
    icon: ChartNoAxesCombined,
  },
  { id: "settings", label: "設定・管理", english: "Settings", icon: Settings2 },
];
function defaultDate(now: Date) {
  const t = jst(now);
  return jst(
    new Date(at(t.date, "12:00").getTime() - ((t.day + 1) % 7) * 86400000),
  ).date;
}
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: string }
> {
  state = { error: "" };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? (
      <main className="fatal">
        <h1>画面の読み込みに失敗しました</h1>
        <p>
          保存データは自動削除していません。再読み込み後も改善しない場合はREADMEの復旧手順を確認してください。
        </p>
        <pre>{this.state.error}</pre>
        <button className="primary" onClick={() => location.reload()}>
          再読み込み
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
export default function App() {
  const runtime = useRuntime();
  const db = runtime.store;
  const { data, error, ready, maintenanceError } = useStore(db);
  const [page, setPage] = useState("home"),
    [date, setDate] = useState(() =>
      runtime.mode === "test"
        ? jst(runtime.now()).date
        : defaultDate(runtime.now()),
    ),
    [now, setNow] = useState(runtime.now()),
    [online, setOnline] = useState(navigator.onLine),
    [menu, setMenu] = useState(false),
    [toastText, setToast] = useState(""),
    [prediction, setPrediction] = useState<Forecast | null>(null),
    [calculating, setCalculating] = useState(false),
    [calculationError, setCalculationError] = useState(""),
    [pwa, setPwa] = useState<PwaState>({
      registration: null,
      waiting: false,
      offlineReady: false,
      error: "",
    });
  useEffect(() => {
    setupPwa(setPwa);
    const on = () => setOnline(navigator.onLine);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    const timer = setInterval(() => setNow(runtime.now()), 1000);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!toastText) return;
    const timer = setTimeout(() => setToast(""), 6000);
    return () => clearTimeout(timer);
  }, [toastText]);
  function navigate(id: string) {
    setPage(id);
    setMenu(false);
    window.scrollTo({ top: 0 });
  }
  const observations = recordsAtOrBefore(data.observations, now);
  const pos = recordsAtOrBefore(data.pos, now);
  const origin = latestRecordAtOrBefore(observations, now, date);
  const model = modelAtOrBefore(data.models, data.settings.modelId, now);
  const predictionKey =
    ready && origin && model
      ? JSON.stringify({
          origin,
          observations,
          pos,
          model,
          settings: data.settings,
        })
      : "";
  useEffect(() => {
    let cancelled = false;
    setPrediction(null);
    setCalculationError("");
    if (!origin || !model || !ready) {
      setCalculating(false);
      return;
    }
    setCalculating(true);
    compute<Forecast>({
      type: "forecast",
      mode: runtime.mode,
      now: runtime.now().toISOString(),
      origin,
      observations,
      pos,
      model,
      settings: data.settings,
    })
      .then(async (result) => {
        if (cancelled) return;
        await db.forecasts.add(result);
        if (!cancelled) setPrediction(result);
      })
      .catch((e) => {
        if (!cancelled) setCalculationError(message(e));
      })
      .finally(() => {
        if (!cancelled) setCalculating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [predictionKey]);
  const context: Context | null = useMemo(
    () =>
      origin && prediction
        ? {
            origin,
            points: prediction.points,
            rates: data.rates,
            settings: data.settings,
            mode: runtime.mode,
            now: new Date(
              Math.floor(now.getTime() / 60000) * 60000,
            ).toISOString(),
          }
        : null,
    [origin, prediction, data.rates, data.settings, now, runtime.mode],
  );
  if (error)
    return (
      <main className="fatal">
        <h1>端末データを開けませんでした</h1>
        <Notice tone="red">{error}</Notice>
        <p>
          データ保護のためIndexedDBを削除・初期化していません。Safariのサイトデータを消さず、以前のアプリまたは外部バックアップから復旧してください。
        </p>
        <button className="primary" onClick={() => location.reload()}>
          再読み込み
        </button>
      </main>
    );
  return (
    <div className="app-shell">
      <aside className={`sidebar ${menu ? "open" : ""}`}>
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            navigate("home");
          }}
        >
          <img src="./icon.svg" width="40" height="40" alt="" />
          <div>
            <strong>
              MANEKI<span>FORECAST</span>
            </strong>
          </div>
        </a>
        <div className="store-chip">
          <MapPin size={15} />
          <div>
            新宿東口店<small>SHINJUKU EAST</small>
          </div>
          <span className="status-dot" />
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav aria-label="メインメニュー">
          {navigation.map((n) => (
            <button
              aria-label={n.label}
              key={n.id}
              className={page === n.id ? "active" : ""}
              onClick={() => navigate(n.id)}
              aria-current={page === n.id ? "page" : undefined}
            >
              <n.icon size={21} />
              <span>
                {n.label}
                <small>{n.english}</small>
              </span>
              {page === n.id ? <ChevronRight size={15} /> : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="local-label">
            <ShieldCheck size={19} />
            <span>
              この端末で、完結。<small>ローカル保存・端末内AI</small>
            </span>
          </div>
          <div className="version">
            MANEKI FORECAST <span>v1.0</span>
          </div>
        </div>
      </aside>
      {menu ? (
        <button
          className="nav-scrim"
          aria-label="メニューを閉じる"
          onClick={() => setMenu(false)}
        />
      ) : null}
      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu"
              aria-label="メニューを開く"
              onClick={() => setMenu(!menu)}
            >
              <Menu size={22} />
            </button>
            <span>店舗オペレーション</span>
            <ChevronRight size={13} />
            <strong>{navigation.find((n) => n.id === page)?.label}</strong>
          </div>
          <div className="topbar-right">
            {runtime.mode === "test" ? (
              <span className="badge amber">テストモード</span>
            ) : null}
            <span className="connection">
              {online ? <Wifi size={14} /> : <WifiOff size={14} />}
              <span>{online ? "オンライン" : "オフライン"}</span>
            </span>
            <span className="live-clock">
              {clock(now)}
              <small>JST</small>
            </span>
            <span className="avatar">東</span>
          </div>
        </header>
        <main className="main-content">
          <RunModeControls />
          <div className="date-row">
            <div className="operating-label">
              <i />
              {runtime.mode === "test"
                ? "仮想日時での検証"
                : "土曜日のオペレーション"}{" "}
              <span>
                {runtime.mode === "test"
                  ? "曜日・時刻の制限なし"
                  : "12:00 — 23:00"}
              </span>
            </div>
            <label className="date-picker">
              <span>対象日</span>
              <input
                aria-label="対象日"
                type="date"
                value={date}
                onChange={(e) => {
                  if (e.target.value) setDate(e.target.value);
                }}
              />
            </label>
          </div>
          <div className="date-caption">{displayDate(at(date, "12:00"))}</div>
          {!ready ? (
            <div className="loading-screen">端末データを読み込んでいます…</div>
          ) : (
            <>
              {maintenanceError ? <Notice>{maintenanceError}</Notice> : null}
              {page === "home" && data.rates.some((r) => !r.confirmed) ? (
                <Notice>
                  一部プランの料金条件は確認待ちです。有効期間・適用資格・不一致を設定・管理で確認してください。
                  <button
                    className="text-button"
                    onClick={() => navigate("settings")}
                  >
                    料金を確認
                  </button>
                </Notice>
              ) : null}
              {calculationError ? (
                <Notice tone="red">
                  予測を更新できませんでした：{calculationError}
                </Notice>
              ) : null}
              {pwa.waiting && page !== "settings" ? (
                <Notice>
                  アプリの更新があります。設定・管理からバックアップ後に更新してください。
                  <button
                    className="text-button"
                    onClick={() => navigate("settings")}
                  >
                    設定を開く
                  </button>
                </Notice>
              ) : null}
              {!aiAvailable(runtime.mode, now) &&
              ["admission", "extension"].includes(page) ? (
                <>
                  <h1>
                    {page === "admission" ? "新規受付制限" : "AI延長判断"}
                  </h1>
                  <Notice>
                    {HOURS_MESSAGE} 現在日時：{jst(now).date} {clock(now)}{" "}
                    JST。開発・検証には上部のテストモードを使用してください。
                  </Notice>
                </>
              ) : (
                <Suspense
                  fallback={
                    <div className="loading-screen">画面を準備しています…</div>
                  }
                >
                  {page === "home" ? (
                    <Home
                      data={data}
                      date={date}
                      origin={origin}
                      prediction={prediction}
                      navigate={navigate}
                      calculating={calculating}
                    />
                  ) : page === "input" ? (
                    <Input
                      key={date}
                      data={data}
                      date={date}
                      toast={setToast}
                    />
                  ) : page === "admission" ? (
                    <Admission
                      data={data}
                      date={date}
                      context={context}
                      toast={setToast}
                    />
                  ) : page === "extension" ? (
                    <Extension data={data} toast={setToast} />
                  ) : page === "analysis" ? (
                    <Analysis data={data} toast={setToast} />
                  ) : (
                    <Settings data={data} pwa={pwa} toast={setToast} />
                  )}
                </Suspense>
              )}
            </>
          )}
        </main>
      </div>
      {toastText ? (
        <div className="toast" role="status">
          <CheckCircle2 size={19} />
          {toastText}
          <button aria-label="通知を閉じる" onClick={() => setToast("")}>
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
}
