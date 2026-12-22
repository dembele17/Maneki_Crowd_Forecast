import {
  Area,
  Line,
  ComposedChart,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import type { ForecastPoint, Observation } from "../domain/schema";
import { clock } from "../domain/time";
import { Empty } from "./ui";
export default function ForecastChart({
  points,
  observations = [],
}: {
  points: ForecastPoint[];
  observations?: Observation[];
}) {
  if (!points.length && !observations.length)
    return (
      <Empty title="最初の実測から、予測がはじまります">
        空室数と退室予定を入力すると、30分刻みで6時間先まで表示します。
      </Empty>
    );
  const data = [
    ...observations
      .slice(-5)
      .map((o) => ({ time: new Date(o.at).getTime(), actual: o.vacant })),
    ...points.map((p) => ({
      time: new Date(p.at).getTime(),
      predicted: p.vacant,
      band: [p.low, p.high],
    })),
  ].sort((a, b) => a.time - b.time);
  return (
    <div
      className="forecast-chart"
      role="img"
      aria-label="空室数の実測と6時間予測グラフ。薄緑は予測幅。"
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={data}
          margin={{ top: 12, right: 16, left: -18, bottom: 0 }}
        >
          <CartesianGrid
            strokeDasharray="3 5"
            vertical={false}
            stroke="#e6ebe5"
          />
          <XAxis
            dataKey="time"
            type="number"
            domain={["dataMin", "dataMax"]}
            ticks={data
              .filter((r) => new Date(r.time).getUTCMinutes() === 0)
              .map((r) => r.time)}
            tickFormatter={(v) => clock(new Date(v))}
            tickLine={false}
            axisLine={false}
            minTickGap={30}
            tick={{ fill: "#839089", fontSize: 12 }}
          />
          <YAxis
            domain={[0, 46]}
            ticks={[0, 10, 20, 30, 40, 46]}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "#839089", fontSize: 12 }}
          />
          <Tooltip
            labelFormatter={(v) => clock(new Date(Number(v)))}
            formatter={(v, n) => [
              Array.isArray(v) ? `${v[0]}〜${v[1]}室` : `${v}室`,
              n === "predicted"
                ? "予測空室"
                : n === "actual"
                  ? "実測空室"
                  : "予測幅",
            ]}
            contentStyle={{ borderRadius: 12, border: "1px solid #dfe6df" }}
          />
          <ReferenceLine y={0} stroke="#d7dfd6" />
          <Area
            isAnimationActive={false}
            type="monotone"
            dataKey="band"
            stroke="none"
            fill="#dbe8cb"
            fillOpacity={0.65}
            connectNulls
          />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="predicted"
            stroke="#287a61"
            strokeWidth={3}
            dot={false}
            strokeDasharray="6 4"
            connectNulls
          />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="actual"
            stroke="#b5a270"
            strokeWidth={3}
            dot={{ r: 4, fill: "#b5a270", strokeWidth: 0 }}
            connectNulls
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
