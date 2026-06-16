import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from "react-native";

import { HealthNativeTimeline } from "../../src/components/journey/HealthNativeTimeline";
import { getLocaleDictionary, useTranslation } from "../../src/i18n";
import {
  countUserHealthRecords,
  fetchHealthRecordsForTimeline,
  invokeHealthSyncStorybook,
} from "../../src/lib/healthStorybook";
import { buildHealthTimelineModel, type HealthTimelineModel } from "../../src/lib/healthTimelineSummary";
import { supabase } from "../../src/lib/supabase";

const HEALTH_TIMELINE_TRIGGER = "health_sync_timeline";

type TimelineChapter = {
  chapter_title: string;
  content: string;
  generated_at: string;
};

function splitMarkdownish(content: string): { kind: "h2" | "body"; text: string }[] {
  const out: { kind: "h2" | "body"; text: string }[] = [];
  const lines = content.split("\n");
  let buf: string[] = [];
  const flushBody = () => {
    const t = buf.join("\n").trim();
    if (t) out.push({ kind: "body", text: t });
    buf = [];
  };
  for (const line of lines) {
    const m = /^##\s+(.+)/.exec(line);
    if (m) {
      flushBody();
      out.push({ kind: "h2", text: m[1]!.trim() });
    } else {
      buf.push(line);
    }
  }
  flushBody();
  return out;
}

const phases = [
  { key: 0, color: "bg-oestra-blush" },
  { key: 1, color: "bg-[#C8B9D6]" },
  { key: 2, color: "bg-[#A78DBF]" },
  { key: 3, color: "bg-oestra-purple" },
] as const;

export default function JourneyScreen() {
  const { t, locale } = useTranslation();
  const phaseLabels = getLocaleDictionary(locale).journey.phases;
  const [timelineChapter, setTimelineChapter] = useState<TimelineChapter | null>(null);
  const [nativeTimeline, setNativeTimeline] = useState<HealthTimelineModel | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(true);
  const [healthRecordCount, setHealthRecordCount] = useState<number | null>(null);
  const [regenerateBusy, setRegenerateBusy] = useState(false);

  const loadJourneyData = useCallback(async () => {
    setTimelineLoading(true);
    try {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) {
        setTimelineChapter(null);
        setNativeTimeline(null);
        setHealthRecordCount(null);
        return;
      }

      const [recordCount, records] = await Promise.all([
        countUserHealthRecords(uid),
        fetchHealthRecordsForTimeline(uid),
      ]);
      setHealthRecordCount(recordCount);
      setNativeTimeline(records.length > 0 ? buildHealthTimelineModel(records) : null);

      const { data, error } = await supabase
        .from("self_book_chapters")
        .select("chapter_title, content, generated_at")
        .eq("user_id", uid)
        .eq("triggered_by", HEALTH_TIMELINE_TRIGGER)
        .order("generated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        console.warn("[journey] self_book_chapters:", error.message);
        setTimelineChapter(null);
        return;
      }
      if (data && typeof data.content === "string" && data.content.length > 0) {
        setTimelineChapter({
          chapter_title: String(data.chapter_title || t("journey.defaultChapterTitle")),
          content: data.content,
          generated_at: String(data.generated_at || ""),
        });
      } else {
        setTimelineChapter(null);
      }
    } finally {
      setTimelineLoading(false);
    }
  }, [t]);

  const regenerateBook = useCallback(async () => {
    setRegenerateBusy(true);
    try {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) return;

      const count = await countUserHealthRecords(uid);
      setHealthRecordCount(count);
      if (count === 0) {
        Alert.alert(t("journey.bookTitle"), t("journey.emptyBookNoRecords"));
        return;
      }

      const { data, error } = await invokeHealthSyncStorybook();
      if (error || !data?.ok) {
        Alert.alert(
          t("journey.bookTitle"),
          t("journey.regenerateFailed", { message: error ?? data?.reason ?? "unknown" }),
        );
        return;
      }
      await loadJourneyData();
    } finally {
      setRegenerateBusy(false);
    }
  }, [loadJourneyData, t]);

  useFocusEffect(
    useCallback(() => {
      void loadJourneyData();
    }, [loadJourneyData]),
  );

  const emptyMessage =
    healthRecordCount != null && healthRecordCount > 0
      ? t("journey.emptyBookHasRecords", { count: healthRecordCount })
      : t("journey.emptyBookNoRecords");

  return (
    <ScrollView className="flex-1 bg-oestra-cream" contentContainerStyle={{ padding: 24, paddingBottom: 40 }}>
      <Text className="pt-10 font-serif-medium text-4xl text-oestra-purple">{t("journey.title")}</Text>

      <View className="mt-8 rounded-3xl bg-white p-5">
        <Text className="font-sans-medium text-sm text-oestra-text-light">{t("journey.timeline")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-4">
          <View className="flex-row gap-3">
            {phases.map((phase, index) => (
              <View key={phase.key} className="items-center">
                <View className={`h-12 w-20 rounded-2xl ${phase.color}`} />
                <Text className="mt-2 font-sans text-xs text-oestra-text-light">{phaseLabels[index]}</Text>
                {index === 1 ? (
                  <View className="mt-1 rounded-full bg-oestra-blush px-2 py-1">
                    <Text className="font-sans text-[10px] text-white">{t("journey.currentPosition")}</Text>
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        </ScrollView>
      </View>

      <View className="mt-6 rounded-3xl bg-white p-5">
        <Text className="font-serif-medium text-2xl text-oestra-purple">{t("journey.nativeTimeline")}</Text>
        <HealthNativeTimeline model={nativeTimeline} loading={timelineLoading} t={t} />
      </View>

      <View className="mt-6 rounded-3xl bg-white p-5">
        <Text className="font-serif-medium text-2xl text-oestra-purple">{t("journey.bookTitle")}</Text>

        {healthRecordCount != null ? (
          <Text className="mt-2 font-sans text-xs text-oestra-text-light">
            {t("journey.healthRecordsCount", { count: healthRecordCount })}
          </Text>
        ) : null}

        <Pressable
          disabled={regenerateBusy || timelineLoading}
          onPress={() => void regenerateBook()}
          className="mt-4 items-center rounded-2xl border border-oestra-purple py-3 disabled:opacity-50"
        >
          <Text className="font-sans-medium text-sm text-oestra-purple">
            {regenerateBusy ? t("journey.regenerateBookBusy") : t("journey.regenerateBook")}
          </Text>
        </Pressable>

        {timelineLoading ? (
          <View className="mt-6 items-center py-4">
            <ActivityIndicator color="#6B4E9E" />
            <Text className="mt-2 font-sans text-xs text-oestra-text-light">{t("journey.loadingBook")}</Text>
          </View>
        ) : timelineChapter ? (
          <View className="mt-4">
            <Text className="font-sans-medium text-base text-oestra-text">{timelineChapter.chapter_title}</Text>
            {timelineChapter.generated_at ? (
              <Text className="mt-1 font-sans text-xs text-oestra-text-light">
                {t("journey.updatedAt", {
                  date: new Date(timelineChapter.generated_at).toLocaleString(),
                })}
              </Text>
            ) : null}
            <View className="mt-4 gap-4">
              {splitMarkdownish(timelineChapter.content).map((block, i) =>
                block.kind === "h2" ? (
                  <Text key={`h-${i}`} className="font-serif-medium text-xl text-oestra-purple">
                    {block.text}
                  </Text>
                ) : (
                  <Text key={`p-${i}`} className="font-sans text-base leading-7 text-oestra-text" selectable>
                    {block.text}
                  </Text>
                ),
              )}
            </View>
          </View>
        ) : (
          <Text className="mt-4 font-sans text-base leading-7 text-oestra-text">{emptyMessage}</Text>
        )}
      </View>
    </ScrollView>
  );
}
