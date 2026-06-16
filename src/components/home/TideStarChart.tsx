import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Polygon } from "react-native-svg";

import type { TideStarDimension, TideStarScores } from "../../types/database";

const DIMENSIONS: {
  key: TideStarDimension;
  angleDeg: number;
  labelZh: string;
  labelEn: string;
  hintZh: string;
  hintEn: string;
  color: string;
}[] = [
  {
    key: "cycle",
    angleDeg: -90,
    labelZh: "周期",
    labelEn: "Cycle",
    hintZh: "经期阶段与症状",
    hintEn: "Phase & symptoms",
    color: "#3D2B4E",
  },
  {
    key: "sleep",
    angleDeg: -18,
    labelZh: "睡眠",
    labelEn: "Sleep",
    hintZh: "时长与质量",
    hintEn: "Duration & quality",
    color: "#6B5A7A",
  },
  {
    key: "movement",
    angleDeg: 54,
    labelZh: "运动",
    labelEn: "Move",
    hintZh: "步数与活动量",
    hintEn: "Steps & activity",
    color: "#A78DBF",
  },
  {
    key: "mood",
    angleDeg: 126,
    labelZh: "心情",
    labelEn: "Mood",
    hintZh: "情绪与能量感",
    hintEn: "Mood & energy",
    color: "#E8A4B8",
  },
  {
    key: "nutrition",
    angleDeg: 198,
    labelZh: "饮食",
    labelEn: "Food",
    hintZh: "饮水与饮食节律",
    hintEn: "Hydration & diet",
    color: "#C8B9D6",
  },
];

const GRID_LEVELS = [0.2, 0.4, 0.6, 0.8, 1];
const MIN_RADIUS_FRACTION = 0.1;

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function scoreRadius(score: number | null | undefined, outerR: number): number {
  if (score == null) return outerR * MIN_RADIUS_FRACTION;
  const clamped = Math.max(0, Math.min(5, score));
  return Math.max((clamped / 5) * outerR, outerR * MIN_RADIUS_FRACTION);
}

function ringPoints(cx: number, cy: number, outerR: number, fraction: number): string {
  return DIMENSIONS.map((d) => {
    const p = polar(cx, cy, outerR * fraction, d.angleDeg);
    return `${p.x},${p.y}`;
  }).join(" ");
}

function dataPoints(cx: number, cy: number, outerR: number, scores: TideStarScores): string {
  return DIMENSIONS.map((d) => {
    const p = polar(cx, cy, scoreRadius(scores[d.key], outerR), d.angleDeg);
    return `${p.x},${p.y}`;
  }).join(" ");
}

export interface TideStarChartProps {
  scores: TideStarScores;
  size?: number;
  locale?: "zh" | "en";
  cycleDay?: number;
  cyclePhaseLabel?: string;
  onDimensionPress?: (dimension: TideStarDimension) => void;
  onDimensionLongPress?: (dimension: TideStarDimension) => void;
}

export function TideStarChart({
  scores,
  size = 220,
  locale = "zh",
  cycleDay,
  cyclePhaseLabel,
  onDimensionPress,
  onDimensionLongPress,
}: TideStarChartProps) {
  const canvas = size;
  const cx = canvas / 2;
  const cy = canvas / 2;
  const outerR = size * 0.38;
  const dataPolygon = dataPoints(cx, cy, outerR, scores);

  return (
    <View style={styles.root}>
      {cycleDay != null && cyclePhaseLabel ? (
        <Text style={styles.cycleLine}>
          {locale === "en" ? "Cycle day" : "周期第"} {cycleDay} {locale === "en" ? "·" : "天 ·"}{" "}
          {cyclePhaseLabel}
        </Text>
      ) : null}

      <View style={styles.chartWrap}>
        <Svg width={canvas} height={canvas}>
          {GRID_LEVELS.map((level) => (
            <Polygon
              key={`ring-${level}`}
              points={ringPoints(cx, cy, outerR, level)}
              fill="none"
              stroke="#E8E4DD"
              strokeWidth={level === 1 ? 1.5 : 1}
              strokeDasharray={level === 1 ? undefined : "4 4"}
            />
          ))}

          {DIMENSIONS.map((d) => {
            const tip = polar(cx, cy, outerR, d.angleDeg);
            return (
              <Line
                key={`axis-${d.key}`}
                x1={cx}
                y1={cy}
                x2={tip.x}
                y2={tip.y}
                stroke="#E8E4DD"
                strokeWidth={1}
              />
            );
          })}

          <Polygon
            points={dataPolygon}
            fill="#E8A4B8"
            fillOpacity={0.28}
            stroke="#3D2B4E"
            strokeWidth={2}
            strokeLinejoin="round"
          />

          {DIMENSIONS.map((d) => {
            const r = scoreRadius(scores[d.key], outerR);
            const p = polar(cx, cy, r, d.angleDeg);
            return (
              <Circle
                key={`dot-${d.key}`}
                cx={p.x}
                cy={p.y}
                r={4.5}
                fill="#3D2B4E"
                stroke="#F5F0E8"
                strokeWidth={1.5}
              />
            );
          })}
        </Svg>

        <View style={styles.centerBadge} pointerEvents="none">
          <Text style={styles.overallValue}>
            {scores.overall != null ? scores.overall.toFixed(1) : "—"}
          </Text>
          <Text style={styles.overallLabel}>
            {locale === "en" ? "Energy" : "综合能量"}
          </Text>
        </View>
      </View>

      <View style={styles.legend}>
        {DIMENSIONS.map((d) => {
          const s = scores[d.key];
          const label = locale === "en" ? d.labelEn : d.labelZh;
          const hint = locale === "en" ? d.hintEn : d.hintZh;
          const scoreText = s == null ? "—" : s.toFixed(1);

          return (
            <Pressable
              key={d.key}
              onPress={() => onDimensionPress?.(d.key)}
              onLongPress={() => onDimensionLongPress?.(d.key)}
              style={styles.legendItem}
              accessibilityLabel={`${label} ${scoreText}`}
            >
              <View style={[styles.legendDot, { backgroundColor: d.color }]} />
              <View style={styles.legendTextWrap}>
                <Text style={styles.legendTitle}>
                  {label} · {scoreText}
                </Text>
                <Text style={styles.legendHint} numberOfLines={1}>
                  {hint}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.footerHint}>
        {locale === "en"
          ? "Tap a row for details · long-press to adjust"
          : "点击维度查看详情 · 长按可手动调整"}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: "100%",
    alignItems: "center",
  },
  cycleLine: {
    fontSize: 14,
    color: "#6B6770",
    marginBottom: 12,
    textAlign: "center",
  },
  chartWrap: {
    width: 220,
    height: 220,
    alignItems: "center",
    justifyContent: "center",
  },
  centerBadge: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  overallValue: {
    fontSize: 28,
    fontWeight: "600",
    color: "#3D2B4E",
    lineHeight: 32,
  },
  overallLabel: {
    fontSize: 11,
    color: "#6B6770",
    marginTop: 2,
  },
  legend: {
    width: "100%",
    marginTop: 16,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 10,
  },
  legendItem: {
    width: "48%",
    flexDirection: "row",
    alignItems: "flex-start",
    borderRadius: 12,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E8E4DD",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 5,
    marginRight: 8,
  },
  legendTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  legendTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: "#3D2B4E",
  },
  legendHint: {
    fontSize: 10,
    color: "#6B6770",
    marginTop: 2,
  },
  footerHint: {
    marginTop: 12,
    fontSize: 11,
    color: "#6B6770",
    textAlign: "center",
    paddingHorizontal: 8,
  },
});
