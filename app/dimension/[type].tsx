import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { useTranslation } from "../../src/i18n";
import { supabase } from "../../src/lib/supabase";
import type { DailyDimensions, TideStarDimension } from "../../src/types/database";

const VALID: TideStarDimension[] = ["cycle", "sleep", "movement", "nutrition", "mood"];

const TITLES: Record<TideStarDimension, { zh: string; en: string }> = {
  cycle: { zh: "周期", en: "Cycle" },
  sleep: { zh: "睡眠", en: "Sleep" },
  movement: { zh: "运动", en: "Movement" },
  nutrition: { zh: "饮食", en: "Nutrition" },
  mood: { zh: "心情", en: "Mood" },
};

function localToday(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function DimensionDetailScreen() {
  const { type } = useLocalSearchParams<{ type: string }>();
  const dim = VALID.includes(type as TideStarDimension) ? (type as TideStarDimension) : "cycle";
  const { locale } = useTranslation();
  const [today, setToday] = useState<DailyDimensions | null>(null);
  const [history, setHistory] = useState<DailyDimensions[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth.user?.id;
    if (!uid) {
      setLoading(false);
      return;
    }
    const todayStr = localToday();
    const [{ data: tRow }, { data: hist }] = await Promise.all([
      supabase.from("daily_dimensions").select("*").eq("user_id", uid).eq("date", todayStr).maybeSingle(),
      supabase
        .from("daily_dimensions")
        .select("*")
        .eq("user_id", uid)
        .order("date", { ascending: false })
        .limit(7),
    ]);
    setToday(tRow as DailyDimensions | null);
    setHistory((hist as DailyDimensions[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const scoreKey = `${dim}_score` as keyof DailyDimensions;
  const aiKey = `ai_${dim}_score` as keyof DailyDimensions;
  const score = today ? (today[scoreKey] as number | null) : null;
  const aiScore = today ? (today[aiKey] as number | null) : null;
  const title = locale === "en" ? TITLES[dim].en : TITLES[dim].zh;
  const breakdown = today?.score_breakdown?.[dim];

  return (
    <ScrollView className="flex-1 bg-oestra-cream" contentContainerStyle={{ padding: 24, paddingBottom: 40 }}>
      <Pressable onPress={() => router.back()} className="pt-10">
        <Text className="font-sans text-sm text-oestra-purple">← {title}</Text>
      </Pressable>

      {loading ? (
        <ActivityIndicator color="#3D2B4E" className="mt-12" />
      ) : (
        <View className="mt-8">
          <Text className="font-serif-medium text-3xl text-oestra-purple">{title}</Text>
          <Text className="mt-4 font-sans text-lg text-oestra-text">
            {locale === "en" ? "Today" : "今日评分"}: {score != null ? `${score.toFixed(1)}/5` : "—"}
          </Text>
          {aiScore != null && today?.user_adjusted ? (
            <Text className="mt-1 font-sans text-sm text-oestra-text-light">
              AI {aiScore.toFixed(1)} → {locale === "en" ? "You" : "你"} {score?.toFixed(1)}
            </Text>
          ) : null}

          {breakdown ? (
            <View className="mt-6 rounded-3xl bg-white p-5">
              <Text className="font-sans-medium text-sm text-oestra-text-light">
                {locale === "en" ? "Key data" : "关键数据"}
              </Text>
              <Text className="mt-2 font-sans text-sm leading-6 text-oestra-text" selectable>
                {JSON.stringify(breakdown, null, 2)}
              </Text>
            </View>
          ) : null}

          <View className="mt-6 rounded-3xl bg-white p-5">
            <Text className="font-sans-medium text-sm text-oestra-text-light">
              {locale === "en" ? "Last 7 days" : "近7天"}
            </Text>
            {history.map((row) => {
              const v = row[scoreKey] as number | null;
              return (
                <View key={row.id} className="mt-2 flex-row justify-between border-b border-oestra-mist py-2">
                  <Text className="font-sans text-sm text-oestra-text">{row.date}</Text>
                  <Text className="font-sans-medium text-sm text-oestra-purple">
                    {v != null ? v.toFixed(1) : "—"}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      )}
    </ScrollView>
  );
}
