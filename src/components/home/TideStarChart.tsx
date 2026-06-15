import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Polygon,
  Stop,
  Text as SvgText,
} from "react-native-svg";

import type { TideStarDimension, TideStarScores } from "../../types/database";

const DIMENSIONS: { key: TideStarDimension; angleDeg: number; labelZh: string; labelEn: string }[] = [
  { key: "cycle", angleDeg: -90, labelZh: "周期", labelEn: "Cycle" },
  { key: "sleep", angleDeg: -18, labelZh: "睡眠", labelEn: "Sleep" },
  { key: "movement", angleDeg: 54, labelZh: "运动", labelEn: "Move" },
  { key: "mood", angleDeg: 126, labelZh: "心情", labelEn: "Mood" },
  { key: "nutrition", angleDeg: 198, labelZh: "饮食", labelEn: "Food" },
];

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function pointsForScores(cx: number, cy: number, outerR: number, scores: TideStarScores): string {
  return DIMENSIONS.map((d) => {
    const s = scores[d.key];
    const r = s == null ? 0 : (s / 5) * outerR;
    const p = polar(cx, cy, r, d.angleDeg);
    return `${p.x},${p.y}`;
  }).join(" ");
}

function outerRing(cx: number, cy: number, outerR: number): string {
  return DIMENSIONS.map((d) => {
    const p = polar(cx, cy, outerR, d.angleDeg);
    return `${p.x},${p.y}`;
  }).join(" ");
}

export interface TideStarChartProps {
  scores: TideStarScores;
  size?: number;
  locale?: "zh" | "en";
  onDimensionPress?: (dimension: TideStarDimension) => void;
  onDimensionLongPress?: (dimension: TideStarDimension) => void;
}

export function TideStarChart({
  scores,
  size = 280,
  locale = "zh",
  onDimensionPress,
  onDimensionLongPress,
}: TideStarChartProps) {
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.36;
  const pulse = useSharedValue(1);

  useEffect(() => {
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.02, { duration: 2200, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 2200, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
  }, [pulse]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const innerPoints = pointsForScores(cx, cy, outerR, scores);
  const refPoints = outerRing(cx, cy, outerR);

  return (
    <View style={{ width: size, height: size, alignSelf: "center" }}>
      <Animated.View style={animatedStyle}>
        <Svg width={size} height={size}>
          <Defs>
            <LinearGradient id="starFill" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0%" stopColor="#3D2B4E" stopOpacity="0.35" />
              <Stop offset="100%" stopColor="#E8A4B8" stopOpacity="0.25" />
            </LinearGradient>
          </Defs>

          {DIMENSIONS.map((d, i) => {
            const next = DIMENSIONS[(i + 1) % DIMENSIONS.length]!;
            const p1 = polar(cx, cy, outerR, d.angleDeg);
            const p2 = polar(cx, cy, outerR, next.angleDeg);
            return (
              <Line
                key={`grid-${d.key}`}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke="#E8E4DD"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
            );
          })}

          <Polygon points={refPoints} fill="none" stroke="#E8E4DD" strokeWidth={1.5} strokeDasharray="6 4" />
          <Polygon points={innerPoints} fill="url(#starFill)" stroke="#3D2B4E" strokeWidth={2} />

          {DIMENSIONS.map((d) => {
            const s = scores[d.key];
            const r = s == null ? 0 : (s / 5) * outerR;
            const p = polar(cx, cy, r, d.angleDeg);
            const labelR = outerR + 22;
            const lp = polar(cx, cy, labelR, d.angleDeg);
            const label = locale === "en" ? d.labelEn : d.labelZh;
            const scoreText = s == null ? "—" : s.toFixed(1);
            return (
              <Circle key={`dot-${d.key}`} cx={p.x} cy={p.y} r={5} fill="#3D2B4E" />
            );
          })}

          {DIMENSIONS.map((d) => {
            const s = scores[d.key];
            const labelR = outerR + 22;
            const lp = polar(cx, cy, labelR, d.angleDeg);
            const label = locale === "en" ? d.labelEn : d.labelZh;
            const scoreText = s == null ? "—" : s.toFixed(1);
            return (
              <SvgText
                key={`lbl-${d.key}`}
                x={lp.x}
                y={lp.y}
                fill="#3D2B4E"
                fontSize={11}
                fontWeight="500"
                textAnchor="middle"
              >
                {`${label} ${scoreText}`}
              </SvgText>
            );
          })}

          <SvgText x={cx} y={cy - 6} fill="#3D2B4E" fontSize={28} fontWeight="700" textAnchor="middle">
            {scores.overall != null ? scores.overall.toFixed(1) : "—"}
          </SvgText>
          <SvgText x={cx} y={cy + 16} fill="#6B6770" fontSize={11} textAnchor="middle">
            {locale === "en" ? "Energy" : "综合能量"}
          </SvgText>
        </Svg>
      </Animated.View>

      {DIMENSIONS.map((d) => {
        const s = scores[d.key];
        const r = s == null ? 0 : (s / 5) * outerR;
        const p = polar(cx, cy, Math.max(r, outerR * 0.15), d.angleDeg);
        return (
          <Pressable
            key={`hit-${d.key}`}
            onPress={() => onDimensionPress?.(d.key)}
            onLongPress={() => onDimensionLongPress?.(d.key)}
            style={{
              position: "absolute",
              left: p.x - 24,
              top: p.y - 24,
              width: 48,
              height: 48,
            }}
            accessibilityLabel={d.key}
          />
        );
      })}
    </View>
  );
}
