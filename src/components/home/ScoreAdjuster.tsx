import { useEffect, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";

import type { TideStarDimension } from "../../types/database";

const LABELS: Record<TideStarDimension, { zh: string; en: string }> = {
  cycle: { zh: "周期", en: "Cycle" },
  sleep: { zh: "睡眠", en: "Sleep" },
  movement: { zh: "运动", en: "Movement" },
  nutrition: { zh: "饮食", en: "Nutrition" },
  mood: { zh: "心情", en: "Mood" },
};

interface ScoreAdjusterProps {
  visible: boolean;
  dimension: TideStarDimension | null;
  aiScore: number | null;
  currentScore: number | null;
  locale?: "zh" | "en";
  onClose: () => void;
  onConfirm: (score: number) => void;
  onKeepAi: () => void;
}

export function ScoreAdjuster({
  visible,
  dimension,
  aiScore,
  currentScore,
  locale = "zh",
  onClose,
  onConfirm,
  onKeepAi,
}: ScoreAdjusterProps) {
  const [picked, setPicked] = useState<number>(currentScore ?? aiScore ?? 3);

  useEffect(() => {
    if (visible) setPicked(currentScore ?? aiScore ?? 3);
  }, [visible, currentScore, aiScore, dimension]);

  if (!dimension) return null;
  const label = locale === "en" ? LABELS[dimension].en : LABELS[dimension].zh;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 justify-end bg-black/30" onPress={onClose}>
        <Pressable className="rounded-t-3xl bg-white px-6 pb-10 pt-6" onPress={(e) => e.stopPropagation()}>
          <Text className="font-serif-medium text-xl text-oestra-purple">
            {label} · {locale === "en" ? "AI" : "AI评分"}{" "}
            {aiScore != null ? aiScore.toFixed(1) : "—"}
          </Text>
          <Text className="mt-2 font-sans text-sm text-oestra-text-light">
            {locale === "en" ? "How does this dimension feel today?" : "你觉得今天这个维度如何？"}
          </Text>

          <View className="mt-6 flex-row justify-between">
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable
                key={n}
                onPress={() => setPicked(n)}
                className={`h-12 w-12 items-center justify-center rounded-full ${
                  picked === n ? "bg-oestra-purple" : "bg-oestra-mist"
                }`}
              >
                <Text className={`font-sans-bold ${picked === n ? "text-white" : "text-oestra-text"}`}>{n}</Text>
              </Pressable>
            ))}
          </View>
          <Text className="mt-4 text-center font-sans-medium text-lg text-oestra-purple">{picked.toFixed(1)}</Text>

          <View className="mt-6 flex-row gap-3">
            <Pressable
              onPress={onKeepAi}
              className="flex-1 items-center rounded-2xl border border-oestra-mist py-3"
            >
              <Text className="font-sans-medium text-sm text-oestra-text">
                {locale === "en" ? "Keep AI score" : "保持AI评分"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => onConfirm(picked)}
              className="flex-1 items-center rounded-2xl bg-oestra-purple py-3"
            >
              <Text className="font-sans-medium text-sm text-white">
                {locale === "en" ? "Use my score" : "用我的评分"}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
