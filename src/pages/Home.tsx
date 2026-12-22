import { useRuntime } from "../runtime";
import {
  ArrowRight,
  DoorOpen,
  Users,
  Clock3,
  Wallet,
  ShieldCheck,
  ArrowUpRight,
  Activity,
} from "lucide-react";
import { lazy, Suspense } from "react";
import { Card, Notice, Empty, PageTitle, yen } from "../components/ui";
import type { AppData } from "../data/useStore";
import type { Forecast, Observation } from "../domain/schema";
import { clock, jst, stamp } from "../domain/time";
import { latestRecordAtOrBefore, recordsAtOrBefore } from "../domain/as-of";
const ForecastChart = lazy(() => import("../components/ForecastChart"));
export default function Home({
  data,
  date,
  origin,
  prediction,
  navigate,
  calculating,
}: {
  data: AppData;
  date: string;
  origin?: Observation;
  prediction: Forecast | null;
  navigate: (page: string) => void;
  calculating: boolean;
}) {
  const runtime = useRuntime();
  const now = runtime.now();
  const sales = latestRecordAtOrBefore(data.pos, now, date);
  const stale =
    origin &&
    runtime.now().getTime() - new Date(origin.at).getTime() > 45 * 60000;
  const points = prediction?.points ?? [];
  const maximum = points.length ? Math.max(...points.map((p) => p.risk)) : null;
  const stats = [
    {
      name: "空室数",
      value: origin?.vacant,
      unit: "室",
      icon: DoorOpen,
      label: "総部屋数 46室",
      accent: true,
    },
    {
      name: "使用中の部屋",
      value: origin ? 46 - origin.vacant : undefined,
      unit: "室",
      icon: Users,
      label: "実測空室数から算出",
    },
    {
      name: "30分以内の退室予定",
      value: origin?.departures,
      unit: "室",
      icon: Clock3,
      label: "延長等により変動します",
    },
    {
      name: "POS累計売上",
      value: sales ? yen(sales.total) : undefined,
      unit: "",
      icon: Wallet,
      label: sales
        ? `${clock(sales.at)} 手入力${sales.reset ? "・リセットあり" : ""}`
        : "精算時点の売上・手入力",
    },
  ];
  return (
    <>
      <PageTitle
        eyebrow="STORE OVERVIEW"
        title="今日の状況を、ひと目で。"
        description="新宿東口店の混雑予測と、受付の意思決定をサポートします。"
        action={
          <button className="primary" onClick={() => navigate("input")}>
            実測を入力する <ArrowUpRight size={17} />
          </button>
        }
      />
      <div className="hero-strip">
        <div className="hero-symbol">
          <Activity size={26} />
        </div>
        <div>
          <span className="eyebrow">LOCAL INTELLIGENCE</span>
          <h2>
            {origin
              ? "現場のデータから、次の一手を。"
              : "現場の気づきを、次の一手に。"}
          </h2>
          <p>予測から受付、延長判断まで。最終決定はいつでもスタッフに。</p>
        </div>
        <span className="hero-tag">
          <ShieldCheck size={16} /> iPad内で計算・保存
        </span>
      </div>
      {!origin ? (
        <Notice>
          選択日の実測がまだありません。データ入力から空室数と退室予定を登録してください。
        </Notice>
      ) : stale ? (
        <Notice>
          最終実測から45分以上経過しています。表示は {stamp(origin.at)}{" "}
          時点です。現場の状況を再確認してください。
        </Notice>
      ) : null}
      <div className="stats-grid">
        {stats.map((s) => (
          <article
            key={s.name}
            className={`stat ${s.accent ? "featured" : ""}`}
          >
            <div className="stat-top">
              <span>{s.name}</span>
              <s.icon size={19} />
            </div>
            <div className="stat-value">
              {s.value ?? "—"}
              <small>{s.unit}</small>
            </div>
            <div className="stat-note">{s.label}</div>
            {s.accent && origin ? (
              <div className="room-progress">
                <span style={{ width: `${(origin.vacant / 46) * 100}%` }} />
              </div>
            ) : null}
          </article>
        ))}
      </div>
      <div className="home-main-grid">
        <Card
          title="6時間先までの空室予測"
          eyebrow="CROWD FORECAST"
          action={
            <span className="badge">
              {calculating
                ? "端末内で計算中"
                : prediction
                  ? "30分刻み"
                  : "入力待ち"}
            </span>
          }
        >
          <div className="chart-legend">
            <span>
              <i className="dot measured" />
              実測空室
            </span>
            <span>
              <i className="dot predicted" />
              予測空室
            </span>
            <span>
              <i className="dot range" />
              予測幅（近似）
            </span>
          </div>
          <Suspense
            fallback={
              <div className="chart-loading">グラフを準備しています…</div>
            }
          >
            <ForecastChart
              points={points}
              observations={recordsAtOrBefore(data.observations, now).filter(
                (o) => jst(o.at).date === date,
              )}
            />
          </Suspense>
          <div className="chart-foot">
            <span>
              {origin
                ? `基準：${stamp(origin.at)}`
                : "実測データを入力すると自動更新"}
            </span>
            <span>予測は推定値です</span>
          </div>
        </Card>
        <Card title="混雑の見通し" eyebrow="RISK OUTLOOK" className="risk-card">
          {maximum === null ? (
            <Empty title="実測データを待っています">
              入力後に混雑リスクを表示します。
            </Empty>
          ) : (
            <>
              <div className={`risk-level ${maximum > 0.65 ? "high" : ""}`}>
                <span className="status-dot" />
                {maximum > 0.65
                  ? "混雑に注意"
                  : maximum > 0.35
                    ? "混雑の可能性あり"
                    : "比較的ゆとりあり"}
              </div>
              <p>
                今後6時間の最大満室リスク
                <br />
                <strong className="risk-number">
                  {Math.round(maximum * 100)}
                  <small>%</small>
                </strong>
              </p>
              <p className="muted">
                来店需要は直接観測していません。予測幅を含め、現場の状況と照らし合わせてください。
              </p>
              <div className="risk-times">
                {points
                  .filter((_, i) => i % 2 === 0)
                  .map((p) => (
                    <div key={p.at}>
                      <span>{clock(p.at)}</span>
                      <i
                        className={
                          p.risk > 0.65
                            ? "busy"
                            : p.risk > 0.35
                              ? "medium"
                              : "calm"
                        }
                      />
                      <small>約{Math.round(p.vacant)}室</small>
                    </div>
                  ))}
              </div>
            </>
          )}
        </Card>
      </div>
      <div className="section-label">
        受付を、もっとスムーズに。<span>DECISION SUPPORT</span>
      </div>
      <div className="action-grid">
        <button className="action-card" onClick={() => navigate("admission")}>
          <span className="action-icon green">
            <DoorOpen />
          </span>
          <div>
            <span className="eyebrow">NEW ARRIVALS</span>
            <h3>新規受付制限</h3>
            <p>プラン・人数別に、受付時間の目安を確認。</p>
          </div>
          <ArrowRight size={22} />
        </button>
        <button className="action-card" onClick={() => navigate("extension")}>
          <span className="action-icon orange">
            <Clock3 />
          </span>
          <div>
            <span className="eyebrow">EXTENSION ADVISOR</span>
            <h3>AI延長判断</h3>
            <p>追加売上と機会損失から、延長の選択肢を比較。</p>
          </div>
          <ArrowRight size={22} />
        </button>
      </div>
      <div className="page-foot">
        <span>
          <ShieldCheck size={14} /> データはこの端末だけに保存されます
        </span>
        <span>最終実測 {origin ? stamp(origin.at) : "未入力"}（日本時間）</span>
      </div>
    </>
  );
}
