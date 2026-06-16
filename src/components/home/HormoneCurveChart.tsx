import { Text, View, useWindowDimensions } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";

import {
  axisLevelLabel,
  axisPercent,
  buildEndocrineAxisCurves,
  ENDOCRINE_AXES,
  estimateTodayAxes,
  type EndocrineAxisKey,
  type TodayHealthSignals,
} from "../../lib/endocrineAxes";

export interface HormoneCurveChartProps {
  cycleDay: number;
  cycleLength: number;
  periodLength: number;
  healthSignals: TodayHealthSignals;
  locale?: "zh" | "en";
  width?: number;
  height?: number;
}

function pathFromSeries(points: { x: number; y: number }[]): string {
  if (!points.length) return "";
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

export function HormoneCurveChart({
  cycleDay,
  cycleLength,
  periodLength,
  healthSignals,
  locale = "zh",
  width,
  height = 148,
}: HormoneCurveChartProps) {
  const { width: windowWidth } = useWindowDimensions();
  const chartWidth = width ?? Math.min(320, Math.max(260, windowWidth - 80));
  const padL = 8;
  const padR = 8;
  const padT = 10;
  const padB = 24;
  const innerW = chartWidth - padL - padR;
  const innerH = height - padT - padB;

  const series = buildEndocrineAxisCurves(cycleLength, periodLength);
  const maxDay = series.length;
  const clampedDay = Math.max(1, Math.min(maxDay, cycleDay));
  const baseline = series[clampedDay - 1] ?? series[0]!;
  const today = estimateTodayAxes(baseline, healthSignals, locale);

  const mapX = (day: number) => padL + ((day - 1) / Math.max(1, maxDay - 1)) * innerW;
  const mapY = (v: number) => padT + innerH - clamp01(v) * innerH;

  function clamp01(v: number) {
    return Math.min(1, Math.max(0, v));
  }

  const todayX = mapX(clampedDay);

  const curves: { key: EndocrineAxisKey; color: string; baselinePts: { x: number; y: number }[] }[] =
    ENDOCRINE_AXES.map((axis) => ({
      key: axis.key,
      color: axis.color,
      baselinePts: series.map((p) => ({ x: mapX(p.day), y: mapY(p[axis.key]) })),
    }));

  const todayDots = ENDOCRINE_AXES.map((axis) => ({
    key: axis.key,
    color: axis.color,
    cx: todayX,
    cy: mapY(today[axis.key]),
  }));

  return (
    <View>
      <Text className="mb-1 font-sans-medium text-sm text-oestra-purple">
        {locale === "en" ? "Endocrine axes (estimated)" : "内分泌轴节律测算"}
      </Text>
      <Text className="mb-2 font-sans text-[10px] leading-4 text-oestra-text-light">
        {locale === "en"
          ? "Illustrative model from cycle phase + today's synced health. Not a lab result."
          : "基于周期阶段与今日健康数据的示意测算，非实验室检测结果。"}
      </Text>

      <View style={{ alignItems: "center", width: "100%" }}>
        <Svg width={chartWidth} height={height}>
        <Line x1={padL} y1={padT + innerH} x2={chartWidth - padR} y2={padT + innerH} stroke="#E8E4DD" strokeWidth={1} />
        {curves.map((c) => (
          <Path
            key={c.key}
            d={pathFromSeries(c.baselinePts)}
            fill="none"
            stroke={c.color}
            strokeWidth={2.5}
            strokeOpacity={0.85}
          />
        ))}
        <Line
          x1={todayX}
          y1={padT}
          x2={todayX}
          y2={padT + innerH}
          stroke="#3D2B4E"
          strokeWidth={1}
          strokeOpacity={0.3}
        />
        {todayDots.map((d) => (
          <Circle key={d.key} cx={d.cx} cy={d.cy} r={5} fill={d.color} stroke="#FAF7F2" strokeWidth={2} />
        ))}
        </Svg>
      </View>

      <View className="mt-2 flex-row items-center justify-between px-1">
        <Text className="font-sans text-[10px] text-oestra-text-light">
          {locale === "en" ? "Cycle start" : "周期初"}
        </Text>
        <Text className="font-sans text-[10px] text-oestra-text-light">
          {locale === "en" ? `Today · day ${clampedDay}` : `今天 · 第 ${clampedDay} 天`}
        </Text>
        <Text className="font-sans text-[10px] text-oestra-text-light">
          {locale === "en" ? "Cycle end" : "周期末"}
        </Text>
      </View>

      <View className="mt-3 gap-2">
        {ENDOCRINE_AXES.map((axis) => {
          const value = today[axis.key];
          const level = axisLevelLabel(value, locale);
          const pct = axisPercent(value);
          const driverList = today.drivers[axis.key] ?? [];
          return (
            <View key={axis.key} className="rounded-2xl bg-oestra-cream px-3 py-2.5">
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-2">
                  <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: axis.color }} />
                  <Text className="font-sans-medium text-xs text-oestra-purple">
                    {locale === "en" ? axis.labelEn : axis.labelZh}
                  </Text>
                </View>
                <Text className="font-sans-medium text-xs text-oestra-text">
                  {pct}% · {level}
                </Text>
              </View>
              <Text className="mt-1 font-sans text-[10px] text-oestra-text-light">
                {locale === "en" ? axis.axisEn : axis.axisZh}
              </Text>
              <Text className="mt-0.5 font-sans text-[10px] leading-4 text-oestra-text">
                {locale === "en" ? axis.roleEn : axis.roleZh}
              </Text>
              {driverList.length > 0 ? (
                <Text className="mt-1 font-sans text-[10px] text-oestra-text-light">
                  {locale === "en" ? "Today: " : "今日参考："}
                  {driverList.join(locale === "en" ? " · " : " · ")}
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}
