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
import { TideStarChart } from "../../src/components/home/TideStarChart";
import { useCycleData } from "../../src/hooks/useCycleData";
import { useTideStar } from "../../src/hooks/useTideStar";
import { useTranslation } from "../../src/i18n";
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

export default function HomeScreen() {
  const { t, locale } = useTranslation();
  const { dimensions, loading, error, load, adjustScore } = useTideStar();
  const { currentCycleDay, currentPhase } = useCycleData();
  const [adjusterDim, setAdjusterDim] = useState<TideStarDimension | null>(null);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const scores = useMemo(
    () => ({
      cycle: dimensions?.cycle_score ?? null,
      sleep: dimensions?.sleep_score ?? null,
      movement: dimensions?.movement_score ?? null,
      nutrition: dimensions?.nutrition_score ?? null,
      mood: dimensions?.mood_score ?? null,
      overall: dimensions?.overall_energy ?? null,
    }),
    [dimensions],
  );

  const phaseLabel =
    locale === "en"
      ? PHASE_EN[currentPhase] ?? currentPhase
      : PHASE_ZH[currentPhase] ?? currentPhase;

  const aiScoreFor = (d: TideStarDimension) => {
    const key = `ai_${d}_score` as keyof typeof dimensions;
    return dimensions?.[key] as number | null | undefined ?? null;
  };

  return (
    <View className="flex-1 bg-oestra-cream">
      <View className="border-b border-oestra-mist px-6 pb-4 pt-14">
        <Text className="font-serif-medium text-2xl text-oestra-purple">
          Oestra · {locale === "en" ? "Tide Star" : "潮汐星图"}
        </Text>
      </View>

      <View className="items-center px-6 py-6">
        {loading ? (
          <ActivityIndicator color="#3D2B4E" className="my-16" />
        ) : (
          <TideStarChart
            scores={scores}
            locale={locale}
            onDimensionPress={(d) => router.push(`/dimension/${d}`)}
            onDimensionLongPress={(d) => setAdjusterDim(d)}
          />
        )}
        <Text className="mt-4 font-sans text-sm text-oestra-text-light">
          {locale === "en" ? "Cycle day" : "周期第"} {currentCycleDay} {locale === "en" ? "·" : "天 ·"}{" "}
          {phaseLabel}
        </Text>
        {error ? <Text className="mt-2 font-sans text-xs text-oestra-blush">{error}</Text> : null}
        {!loading && !dimensions ? (
          <Text className="mt-4 text-center font-sans text-sm text-oestra-text-light">
            {locale === "en"
              ? "Log your first day to light up your star."
              : "记录第一天，点亮你的星星。"}
          </Text>
        ) : null}
      </View>

      <ScrollView className="flex-1 px-6" contentContainerStyle={{ paddingBottom: 48 }}>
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
