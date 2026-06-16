import { useFocusEffect } from "@react-navigation/native";
import { router } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";

import { ScoreAdjuster } from "../../src/components/home/ScoreAdjuster";
import { DailyLuckyNoteCard } from "../../src/components/home/DailyLuckyNoteCard";
import { HormoneCurveChart } from "../../src/components/home/HormoneCurveChart";
import { TideStarChart } from "../../src/components/home/TideStarChart";
import { useCycleData } from "../../src/hooks/useCycleData";
import { useTodayHealthSignals } from "../../src/hooks/useTodayHealthSignals";
import { useTideStar } from "../../src/hooks/useTideStar";
import { useTranslation } from "../../src/i18n";
import { getDailyLuckyNote } from "../../src/lib/dailyLuckyNote";
import type { TideStarDimension } from "../../src/types/database";

const PHASE_ZH: Record<string, string> = {
  menstrual: "月经期",
  follicular: "卵泡期",
  ovulation: "排卵期",
  luteal: "黄体期",
};

const PHASE_EN: Record<string, string> = {
  menstrual: "Menstrual",
  follicular: "Follicular",
  ovulation: "Ovulation",
  luteal: "Luteal",
};

function pickScore(
  current: number | null | undefined,
  baseline: number | null | undefined,
): number | null {
  if (current != null) return current;
  if (baseline != null) return baseline;
  return null;
}

export default function HomeScreen() {
  const { locale } = useTranslation();
  const { dimensions, loading, refreshing, error, refresh, adjustScore, today } = useTideStar();
  const { currentCycleDay, currentPhase, typicalCycleLengthDays, typicalPeriodLengthDays } = useCycleData();
  const [adjusterDim, setAdjusterDim] = useState<TideStarDimension | null>(null);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const scores = useMemo(
    () => ({
      cycle: pickScore(dimensions?.cycle_score, dimensions?.ai_cycle_score),
      sleep: pickScore(dimensions?.sleep_score, dimensions?.ai_sleep_score),
      movement: pickScore(dimensions?.movement_score, dimensions?.ai_movement_score),
      nutrition: pickScore(dimensions?.nutrition_score, dimensions?.ai_nutrition_score),
      mood: pickScore(dimensions?.mood_score, dimensions?.ai_mood_score),
      overall: pickScore(dimensions?.overall_energy, dimensions?.overall_energy),
    }),
    [dimensions],
  );

  const { signals: healthSignals } = useTodayHealthSignals(scores.overall, scores.mood);

  const phaseLabel =
    locale === "en"
      ? PHASE_EN[currentPhase] ?? currentPhase
      : PHASE_ZH[currentPhase] ?? currentPhase;

  const aiScoreFor = (d: TideStarDimension) => {
    const key = `ai_${d}_score` as keyof typeof dimensions;
    return dimensions?.[key] as number | null | undefined ?? null;
  };

  const hasAnyScore = Object.values(scores).some((v) => v != null);

  const luckyNote = useMemo(() => {
    if (dimensions?.lucky_note?.trim()) return dimensions.lucky_note.trim();
    return getDailyLuckyNote(today, dimensions?.user_id, currentPhase, locale);
  }, [currentPhase, dimensions?.lucky_note, dimensions?.user_id, locale, today]);

  const luckyDateLabel = useMemo(() => {
    const d = new Date(`${today}T12:00:00`);
    if (locale === "en") {
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric", weekday: "short" });
    }
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }, [locale, today]);

  return (
    <View className="flex-1 bg-oestra-cream">
      <View className="border-b border-oestra-mist px-6 pb-4 pt-14">
        <View className="flex-row items-center justify-between">
          <Text className="font-serif-medium text-2xl text-oestra-purple">
            Oestra · {locale === "en" ? "Tide Star" : "潮汐星图"}
          </Text>
          {refreshing ? <ActivityIndicator size="small" color="#3D2B4E" /> : null}
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 48, flexGrow: 1 }}
        showsVerticalScrollIndicator
      >
        <View className="items-center px-4 py-4">
          {loading && !hasAnyScore ? (
            <View className="my-8 items-center">
              <ActivityIndicator color="#3D2B4E" />
              <Text className="mt-3 font-sans text-sm text-oestra-text-light">
                {locale === "en" ? "Loading your star…" : "正在加载星图…"}
              </Text>
            </View>
          ) : (
            <TideStarChart
              scores={scores}
              locale={locale}
              cycleDay={currentCycleDay}
              cyclePhaseLabel={phaseLabel}
              onDimensionPress={(d) => router.push(`/dimension/${d}`)}
              onDimensionLongPress={(d) => setAdjusterDim(d)}
            />
          )}

          <Text className="mt-2 px-4 text-center font-sans text-[11px] leading-5 text-oestra-text-light">
            {locale === "en"
              ? "Baseline from synced health data; chat and long-press adjust scores."
              : "默认以健康同步数据为基线；对话或长按维度可微调。"}
          </Text>
          {error ? <Text className="mt-2 font-sans text-xs text-oestra-blush">{error}</Text> : null}
          {!loading && !hasAnyScore ? (
            <Text className="mt-4 text-center font-sans text-sm text-oestra-text-light">
              {locale === "en"
                ? "Sync health in Profile to light up your star."
                : "在「我的」同步健康数据，点亮你的星星。"}
            </Text>
          ) : null}
        </View>

        <DailyLuckyNoteCard note={luckyNote} dateLabel={luckyDateLabel} locale={locale} />

        <View className="mx-6 mb-4 rounded-3xl bg-white p-4">
          <HormoneCurveChart
            cycleDay={currentCycleDay}
            cycleLength={typicalCycleLengthDays}
            periodLength={typicalPeriodLengthDays}
            healthSignals={healthSignals}
            locale={locale}
          />
        </View>

        <View className="px-6">
          {dimensions?.star_description ? (
            <View className="mb-4 rounded-3xl bg-white p-5">
              <Text className="font-sans-medium text-xs text-oestra-purple">✨</Text>
              <Text className="mt-2 font-sans text-base leading-7 text-oestra-text">
                {dimensions.star_description}
              </Text>
            </View>
          ) : null}

          {dimensions?.daily_insight ? (
            <View className="mb-4 rounded-3xl bg-white p-5">
              <Text className="font-sans-medium text-xs text-oestra-purple">💡</Text>
              <Text className="mt-2 font-sans text-base leading-7 text-oestra-text">{dimensions.daily_insight}</Text>
            </View>
          ) : null}

          <Pressable
            onPress={() => router.push("/(tabs)/chat")}
            className="mb-4 items-center rounded-2xl bg-oestra-purple py-4"
          >
            <Text className="font-sans-medium text-base text-white">
              {locale === "en" ? "Talk about how you feel today…" : "和我聊聊今天的感受…"}
            </Text>
          </Pressable>

          {dimensions?.cross_dimension_insight ? (
            <View className="rounded-3xl bg-white p-5">
              <Text className="font-sans-medium text-sm text-oestra-purple">
                {locale === "en" ? "Cross-dimension" : "跨维度发现"}
              </Text>
              <Text className="mt-2 font-sans text-base leading-7 text-oestra-text">
                {dimensions.cross_dimension_insight}
              </Text>
            </View>
          ) : null}
        </View>
      </ScrollView>

      <ScoreAdjuster
        visible={adjusterDim != null}
        dimension={adjusterDim}
        aiScore={adjusterDim ? aiScoreFor(adjusterDim) : null}
        currentScore={adjusterDim ? scores[adjusterDim] : null}
        locale={locale}
        onClose={() => setAdjusterDim(null)}
        onKeepAi={() => setAdjusterDim(null)}
        onConfirm={async (n) => {
          if (!adjusterDim) return;
          await adjustScore(adjusterDim, n, false);
          setAdjusterDim(null);
        }}
      />
    </View>
  );
}
